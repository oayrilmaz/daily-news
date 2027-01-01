"""Find direct, publicly readable evidence before either editorial request.

Only the fixed sections supplied by the publisher script and their same-host
article links can be read. Nothing from a model or the existing feed is a
request target. Section titles rank leads and never count as evidence.
"""
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import importlib.util
from itertools import combinations
import json
import hashlib
from pathlib import Path
import re
import sys
import time
import unicodedata
from urllib.parse import urljoin, urlsplit


# Python runs in isolated mode. Load only the adjacent checked-in helpers.
def helper(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


r = helper("ptd_source_pages")
feeds = helper("ptd_feeds")

MAX_ARTICLES = 64
PER_HOST = 5
HORIZON = 195
EXCLUDE = re.compile(r"/(?:login|signin|shop|author|tag|topic|video|videos|podcast|live|liveblog|"
                     r"opinion|analysis|comment|sponsored|advertorial|search|gallery|photos|"
                     r"account|logout|settings|signup|privacy|subscribe|offers|donate|contact|register)(?:/|$)|"
                     r"\.(?:xml|json|rss|atom|svg|jpeg|jpg|webp|gif|png|mp4|pdf|zip)$", re.I)
STOP = set("""about after against ahead amid among another around back before being behind breaking
business could down during first following from have into international just last latest live more most
near news next over people report reports said says season second since some than that their them then
there these they this those time today under what where when which while will with world year years
story watch read click article full here video view open headlines updates update hours minute minutes
sunday monday tuesday wednesday thursday friday saturday january february march april june july august
september october november december been both each also even gave give many much
other still such took very were whose would should told week earlier later recently several
almost least through between across including without because according along despite until again
and the for are its but""".split())

# Regional desks often prepend the same local date and attribution to
# unrelated events. Ignore these in the index, not in the original passages.
STOP.update("""este esta estos estas desde para como segun entre sobre tras hasta pero donde
durante luego antes despues tambien mientras fueron dijo anos lunes martes miercoles jueves
viernes sabado domingo enero febrero marzo abril mayo junio julio agosto septiembre octubre
noviembre diciembre ontem hoje pela pelo pelas pelos segundo tambem feira janeiro fevereiro
marco maio junho julho setembro outubro novembro dezembro""".split())

# Short subjects matter on specialist desks. Do not admit every short word,
# bare quantity or calendar year as a distinctive event anchor.
SHORT_SUBJECTS = frozenset("aid oil gas dam law tax ban cap bus jet cup bid fee pay".split())

# These words may be useful in an article but shared boilerplate and a
# news category are insufficient for matching two accounts of an event.
GENERAL = set("""government official source local public international country state minister president
regional national city police prime leader authority chief office spokesperson statement reporter
press agency court company killed death toll people person injured wound missing update
breaking said major time area part place month early late former number confirmed announced
event access service security technology continue highest high lower important issue situation
million billion percent reuters associated agence afp anadolu xinhua
spokesman spokeswoman information detail available further announcement
release result development reaction decision called added made make based effort""".split())

# Descriptions of when or how an account was published are not event details.
GENERAL.update("""morning afternoon evening night weekend overnight daily weekly annual
day hour month period worldwide foreign north south east west northern southern eastern western
according confirmed reported reporting saying told wrote speaking published posted explained
described added announced asked discussed meeting discussion comment statement address talk
view source journalist outlet media spokesman response concern support relation""".split())

# Normalize only regular inflections of common actions. A match still needs
# a separate detail about what happened, not merely the same action verb.
def action_forms(verb):
    stem = verb.removesuffix("e")
    return (verb, verb + ("es" if verb.endswith(("ss", "ch")) else "s"), stem + "ed", stem + "ing")


VERBS = """approve adopt vote enact pass impose lift suspend close reopen open launch
delay halt restart expand extend renew evacuate rescue arrest charge land
damage destroy flood reach defeat sign order reject raise deliver install replace
repair complete start""".split()
ACTION = {form: verb for verb in VERBS for form in action_forms(verb)}
ACTIONS = frozenset(VERBS)


def singular(w):
    if len(w) > 4 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 4 and w.endswith("s") and not w.endswith(("ss", "us", "is")):
        return w[:-1]
    return w


def tokens(value):
    text = unicodedata.normalize("NFKD", value)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    words = re.findall(r"[a-z]{4,}|[0-9]{2,}", text.casefold())
    words += [word for word in re.findall(r"\b[a-z]{3}\b", text.casefold()) if word in SHORT_SUBJECTS]
    words += [w.lower() for w in re.findall(r"\b[A-Z]{2,3}\b", text)]
    return {ACTION.get(w, singular(w)) for w in words if w not in STOP and not re.fullmatch(r"20\d\d", w)}


def specific(terms):
    return {w for w in terms - GENERAL if w.isalpha() and len(w) >= 3}


# A holiday can help find another report but is not a shared person or
# place. Keep separate addresses by different speakers out of the same pair.
OCCASIONS = tokens("Christmas Easter Thanksgiving Ramadan Passover Diwali Hanukkah")

# These clues can prioritize a follow-up read. They never certify the
# independence, timing or accuracy of either account.
DIRECT = re.compile(r"\b(?:reporters?|correspondents?|journalists?|we|our team) "
                    r"(?:(?:at the scene|on site) )?(?:observed|witnessed|interviewed|saw|attended|spoke to)"
                    r"\b|\bwitnesses (?:told|interviewed by)\b", re.I)


def follow_up_index(previous):
    """Index the previous scan's openers, never its URLs as fetch targets."""
    if not isinstance(previous, list) or len(previous) > 144:
        raise ValueError("Invalid prior scan")
    index = defaultdict(list)
    for i, page in enumerate(previous):
        heading, lines = page["heading"], page["lines"]
        if (not isinstance(heading, str) or not 1 <= len(heading) <= 300 or
                not isinstance(lines, list) or len(lines) != 1 or
                not isinstance(lines[0], str) or not 1 <= len(lines[0]) <= 650):
            raise ValueError("Invalid prior evidence hint")
        # This host is used for exclusion only. It is never added to the
        # read allowlist, which is determined solely by the current scan.
        section = urlsplit(page["section"])
        if section.scheme != "https" or not section.hostname:
            raise ValueError("Invalid prior section")
        host = section.hostname.removeprefix("www.")
        head = specific(tokens(heading))
        body = specific(tokens(lines[0]))
        subject = specific(tokens(" ".join(w for w in lines[0].split() if w.islower()))) - ACTIONS - OCCASIONS
        if subject:
            observed = bool(DIRECT.search(lines[0]))
            for term in head & body:
                index[term].append((i, host, head, body, subject, observed))
    return index


def follow_up_seeds(leads, index):
    """Find fresh reporting on previously read events within the read cap.

    A link must already be present in a current index. Look for three terms
    from the prior article's opening, with both a headline anchor and a
    detail beyond names. Each earlier article can prompt just one read.
    """
    if not index:
        return []
    matches = []
    for j, (site, _, label) in enumerate(leads):
        words = specific(tokens(label))
        visited = set()
        for term in words:
            for i, host, head, body, subject, observed in index.get(term, ()):
                if i in visited or host == site.host.removeprefix("www.") or words == head:
                    continue
                visited.add(i)
                shared = words & body
                if len(shared) < 3 or not shared & subject:
                    continue
                score = len(shared) + len(shared & head) + len(shared & subject) + 2 * observed
                matches.append((-score, i, j))
    selected, used = [], set()
    for _, i, j in sorted(matches):
        if i not in used and j not in selected:
            selected.append(j)
            used.add(i)
            if len(selected) == 24:
                break
    return selected


def address(base, href, hosts):
    if (not href or len(href) > 1500 or href.startswith("//") or
            re.search(r"[\x00-\x20\\#?\x7f]|(?:^|/)\.{1,2}(?:/|$)", href)):
        return None
    try:
        url = urljoin(base, href)
        u = r.checked_url(url, hosts)
        if (u.netloc != urlsplit(base).netloc or url == base or EXCLUDE.search(u.path)
                or len(u.path) < 12 or (u.path.count("/") < 2 and "-" not in u.path)):
            return None
        return url
    except (ValueError, r.Hold):
        return None


class Section(r.Article):
    def __init__(self, base, hosts):
        super().__init__()
        self.base, self.hosts = base, hosts
        self.links, self.capture = {}, None

    def ignore_tag(self, tag):
        # An article card's own header can contain its only headline link.
        # Retain the masthead, hidden, navigation and sponsorship exclusions.
        if tag == "header" and any(t == "article" for t, _, _ in self.stack):
            return False
        return super().ignore_tag(tag)

    def handle_starttag(self, tag, attrs):
        # On a news index "teaser" is often the class of an article card.
        # It remains excluded from actual evidence by the article reader.
        # Preserve all other markers, including sponsored and hidden.
        if tag in ("article", "a", "h1", "h2", "h3", "h4", "div", "span"):
            attrs = [(k, re.sub(r"(?<![^ _-])teaser(?=[ _-]|$)", "", v, flags=re.I)
                      if k == "class" and v else v) for k, v in attrs]
        super().handle_starttag(tag, attrs)
        if tag == "a":
            self.capture = None
            a = dict(attrs)
            if (len(self.links) >= 50 or not self.stack or self.stack[-1][1] or
                    {"sponsored", "ugc", "nofollow"}.intersection((a.get("rel") or "").lower().split())):
                return
            url = address(self.base, a.get("href"), self.hosts)
            if url:
                self.capture = (url, [], [], a.get("aria-label") or "", a.get("title") or "")

    def handle_data(self, value):
        super().handle_data(value)
        if self.capture and self.stack and not self.stack[-1][1]:
            self.capture[1].append(value)
            if any(t in ("h1", "h2", "h3", "h4") for t, _, _ in self.stack):
                self.capture[2].append(value)

    def handle_endtag(self, tag):
        if tag == "a" and self.capture:
            url, parts, heading, accessible_name, title = self.capture
            self.capture = None
            # A card may wrap a long description, or say just "Read more".
            # Try each label independently, solely to find links to read.
            for value in (" ".join(heading), " ".join(parts), accessible_name, title):
                label = r.tidy(value)
                if 20 <= len(label) <= 380 and len(tokens(label)) >= 2:
                    self.links.setdefault(url, label[:200])
                    break
        super().handle_endtag(tag)

    def leads(self, html):
        self.feed(html)
        self.close()
        if self.restricted or r.GATED.search(r.tidy(" ".join(self.visible))):
            raise r.Hold("restricted")
        if self.canonical and urljoin(self.base, self.canonical) != self.base:
            raise r.Hold("canonical_mismatch")
        return self.links


class Publisher:
    """One worker per host. A refusal ends access to that host for the run."""
    def __init__(self, section, hosts, deadline):
        self.section, self.hosts, self.deadline = section, hosts, deadline
        self.host = r.checked_url(section, hosts).hostname
        self.rules, self.stopped = None, False
        self.counts, self.links = Counter(), {}
        self.requests = 0

    def fetch(self, url):
        u = r.checked_url(url, self.hosts)
        if self.stopped or u.hostname != self.host or u.query:
            raise r.Hold("unsafe_url")
        delay = r.robots_delay(self.rules, u.path)
        if time.monotonic() + delay + 8 > self.deadline:
            raise r.Hold("budget")
        time.sleep(delay)
        if url == self.section and url in feeds.FEEDS:
            return r.get(self.host, u.path, feed=True)
        return r.get(self.host, u.path)

    def load(self, now):
        try:
            if time.monotonic() + 8 > self.deadline:
                raise r.Hold("budget")
            self.rules = r.get(self.host, "/robots.txt", True)
            body = self.fetch(self.section)
            if self.section in feeds.FEEDS:
                try:
                    self.links = feeds.leads(body, self.section, self.hosts, now, address)
                except ValueError as exc:
                    raise r.Hold("layout") from exc
            else:
                self.links = Section(self.section, self.hosts).leads(body)
            self.counts["leads"] = len(self.links)
        except r.Hold as exc:
            self.counts["index_" + exc.args[0]] += 1
        except Exception:
            self.counts["index_network" if self.rules is not None else "robots_unknown"] += 1
        return self

    def read(self, url, now):
        if url not in self.links or self.stopped or self.requests >= PER_HOST:
            return None
        self.requests += 1
        try:
            row = r.extract(self.fetch(url), url, None, as_of=now)
            row["section"] = self.section
            self.counts["read"] += 1
            return row
        except r.Hold as exc:
            failure = exc.args[0]
        except Exception:
            failure = "network"
        self.counts[failure] += 1
        # Save remaining reads for other outlets after repeated unusable
        # layouts. A site refusal still ends access immediately.
        if (failure in {"access_denied", "unsafe_address", "network", "budget"}
                or (failure in {"restricted", "layout", "metadata"} and
                    self.requests == self.counts[failure] == 2)):
            self.stopped = True
        return None


def other_angles(pages, words, containing):
    """Find a different angle on a read story in already observed links.

    A local outlet may headline a specific consequence mentioned later by
    another publisher. Require three shared terms in ONE paragraph, including
    a subject from the headline or lead and a descriptive detail. Do not
    combine scattered background references or treat a link as evidence.
    """
    found = {}
    for i, page in pages.items():
        focus = specific(tokens(page["heading"] + " " + page["lines"][0])) - ACTIONS - OCCASIONS
        for line in page["lines"][3:6]:
            terms = specific(tokens(line))
            anchors = focus & terms
            if not anchors:
                continue
            details = specific(tokens(" ".join(w for w in line.split() if w.islower()))) - ACTIONS - OCCASIONS
            for j in {k for t in anchors for k in containing[t] if k not in pages}:
                shared = terms & words[j]
                if len(shared) >= 3 and shared & details:
                    pair = (min(i, j), max(i, j))
                    found[pair] = max(found.get(pair, 0), len(shared))
    return sorted(found, key=lambda pair: (-found[pair], pair))


def overlaps(labels, pages=None, outlets=None):
    """Sparse term index. A match is a reason to read, never to publish."""
    words = [tokens(label) for label in labels]
    titles = [specific(terms) for terms in words] if outlets else []
    # Distinguish names from the surrounding description. A shared head of
    # state or country alone often links unrelated reports on the same day.
    # Use case only to order reads, never to exclude or verify a source.
    descriptive = [specific(tokens(" ".join(w for w in label.split() if w.islower())))
                   for label in labels]
    if pages:
        # A report can supply names absent from its teaser. Look for these
        # only in links already observed on another approved index.
        for i, p in pages.items():
            context = p["heading"] + " " + " ".join(p["lines"][:3])[:1100]
            words[i] |= specific(tokens(context))
            descriptive[i] |= specific(tokens(" ".join(w for w in context.split() if w.islower())))
    containing = defaultdict(list)
    for index, terms in enumerate(words):
        for term in terms:
            containing[term].append(index)
    weights = Counter()
    for term, indexes in containing.items():
        if len(indexes) > max(24, len(labels) // 8):
            continue
        for a, b in combinations(indexes, 2):
            weights[a, b] += 1
    matches = []
    for (a, b), count in weights.items():
        shared = words[a] & words[b]
        if count < 2 or not specific(shared):
            continue
        ratio = count / len(words[a] | words[b])
        score = min(count, 7) + 2 * ratio + min(len(specific(shared)), 4)
        # Do not spend the first wave on identical syndicated headlines.
        if ratio >= .86:
            score *= .35
        # Reward distinctive corroborating names across desks and avoid
        # re-reading a large cluster of nearly identical syndicated leads.
        score += sum(1 / len(containing[t]) for t in sorted(specific(shared)))
        detail = specific(shared) & (descriptive[a] | descriptive[b])
        if detail and ratio < .86:
            score += min(3, len(detail)) + min(1, sum(1 / len(containing[t]) for t in sorted(detail)))
            if detail & ACTIONS and detail - ACTIONS - OCCASIONS:
                score += 3
            elif not (detail - ACTIONS - OCCASIONS):
                score *= .5
            # A third differently worded headline on another host can
            # prioritize a read. Only use terms in all three index labels.
            if outlets and outlets[a] != outlets[b]:
                anchors = (titles[a] & titles[b]) - OCCASIONS
                subjects = (anchors & detail) - ACTIONS
                candidates = {i for t in subjects if len(containing[t]) <= 12
                              for i in containing[t] if t in titles[i]}
                if len(anchors) >= 3 and any(
                    outlets[i] not in (outlets[a], outlets[b]) and
                    titles[i] not in (titles[a], titles[b]) and len(anchors & titles[i]) >= 3
                    for i in candidates
                ):
                    score += 4
        elif (descriptive[a] and descriptive[b] and not detail):
            score *= .45
        matches.append((-score, a, b))
    ranked = [(a, b) for _, a, b in sorted(matches)]
    if pages:
        known = set(ranked)
        ranked.extend(pair for pair in other_angles(pages, words, containing) if pair not in known)
    return ranked


def event_pairs(rows):
    """Rank candidates, never certify reporting independence or a fact."""
    features = []
    for row in rows:
        paragraphs = [specific(tokens(s)) for s in row["lines"][:6]]
        body = " ".join(row["lines"][:6])
        heading = specific(tokens(row["heading"]))
        lead = paragraphs[0]
        terms = set.union(*paragraphs)
        names = specific(tokens(" ".join(re.findall(r"\b[A-Z][A-Za-z]{2,}\b", body))))
        # Require related details to appear together in each report. A
        # background mention several paragraphs away cannot complete a match.
        windows = [set.union(*paragraphs[i:i+2]) for i in range(max(1, len(paragraphs)-1))]
        features.append((heading, lead, terms, names, windows, paragraphs))
    pairs = []
    for a, b in combinations(range(len(rows)), 2):
        if rows[a]["section"] == rows[b]["section"]:
            continue
        ha, la, ta, na, wa, pa = features[a]
        hb, lb, tb, nb, wb, pb = features[b]
        common = ta & tb
        # Each report must support the connection in visible body text.
        # A shared name alone, or two interesting headlines, cannot do so.
        anchors = common & (ha | hb)
        focus = common & (ha | la) & (hb | lb)
        names = common & na & nb
        if (names and names <= OCCASIONS and
                (na & (ha | la)) - OCCASIONS and (nb & (hb | lb)) - OCCASIONS):
            continue
        # Some local accounts open with an eyewitness or consequence before
        # identifying the event in paragraph two. A match there must include
        # a shared named subject and several concrete details in BOTH openers.
        early = wa[0] & wb[0]
        if (len(early) >= 5 and early & names and early & anchors and
                len(early - names - ACTIONS - OCCASIONS) >= 2):
            focus |= early
        if (len(common) < 3 or not focus or not anchors or
                (not names and len(common) < 5)):
            continue
        # Require a concrete detail in both accounts, beyond the same
        # politicians, institutions or cities. For leads with only a name
        # in common, check for several shared facts later in the text,
        # including a detail from at least one headline.
        details = common - names - OCCASIONS
        if not (details & focus) and not (details & anchors and len(details) >= 3):
            continue
        if len(focus) < 2 and len(common) < 5:
            continue
        subjects = details - ACTIONS
        if not subjects:
            continue
        # Separate acts by the same politician or institution often have
        # the same verb and setting. Look for a common subject in either
        # headline or several corroborating details in the two bodies.
        if (ha & hb & ACTIONS and names & focus and not (subjects & anchors)
                and ha - na - ACTIONS - OCCASIONS and hb - nb - ACTIONS - OCCASIONS
                and len(subjects) < 3):
            continue
        nearby = max((len(shared) for x in wa for y in wb
                      if (shared := x & y) & subjects and shared & anchors), default=0)
        if nearby < 3:
            continue
        # Two long articles on different decisions often repeat the same
        # background. Require a concrete subject in both openings, or a
        # headline detail with strong support in a nearby passage in each.
        # Keep shorter reports and local/eyewitness leads discoverable.
        if min(len(pa), len(pb)) >= 3 and not (
                (early & subjects and len(early) >= 3 and early & anchors) or
                any(len(shared := x & y) >= 5 and shared & anchors & subjects and
                    len(shared & subjects) >= 2 for x in wa for y in wb)):
            continue
        # Spend scarce follow-up reads on stories with several matching
        # details distributed across both texts. Repeating one fact in
        # many paragraphs should not outrank a more detailed account.
        support = min(sum(bool(line & subjects) for line in text) for text in (pa, pb))
        score = (3 * min(len(focus), 5) + 2 * min(len(names), 4) +
                 min(len(anchors), 5) + min(nearby, 10) + 3 * bool(details & ACTIONS) +
                 3 * min(support, len(subjects), 4) + 2 * min(len(early & subjects), 4))
        pairs.append((-score, a, b))
    return [(a, b) for _, a, b in sorted(pairs)]


def read_matches(pages):
    """Distinguish body matches from possible partners while allocating reads.

    A repeated wire or a publication gap over two days will fail the
    publisher's checks. Keep these matches for finding a third outlet but
    do not let them cancel searches for a different account. The final
    ownership, text, dates and independent review checks are still required.
    """
    indexes = list(pages)
    matches = [(indexes[a], indexes[b]) for a, b in event_pairs(list(pages.values()))]
    partners = defaultdict(set)
    # Retain candidates for third-account discovery, but keep looking when
    # matching text is likely a repeat of one dispatch or announcement.
    opening, credits = {}, {}
    agencies = {"apnews.com": "AP", "reuters.com": "Reuters", "aa.com.tr": "Anadolu",
                "en.yna.co.kr": "Yonhap"}
    for i, row in pages.items():
        words = re.findall(r"\w+", " ".join(row["lines"][:2]).casefold())
        opening[i] = {tuple(words[n:n+12]) for n in range(len(words)-11)}
        host = (urlsplit(row["section"]).hostname or "").removeprefix("www.")
        credits[i] = set(row.get("wires", []))
        if host in agencies:
            credits[i].add(agencies[host])
    for a, b in matches:
        left, right = pages[a], pages[b]
        if not credits[a].isdisjoint(credits[b]):
            continue
        if left["heading"].casefold() == right["heading"].casefold():
            continue
        if not opening[a].isdisjoint(opening[b]):
            continue
        if left.get("date") and right.get("date"):
            gap = dt.date.fromisoformat(left["date"]) - dt.date.fromisoformat(right["date"])
            if abs(gap.days) > 2:
                continue
        partners[a].add(b)
        partners[b].add(a)
    return matches, partners


def third_accounts(leads, pages, checked, candidates, relationships=None):
    """Reserve at most two reads in a later wave for possible third accounts.

    A lead must connect to two different already-read outlets whose article
    bodies match. The third article still has to pass every ordinary check.
    """
    if len(pages) < 2:
        return []
    matches, partners = relationships or read_matches(pages)
    if not matches:
        return []
    links = defaultdict(dict)
    for rank, (a, b) in enumerate(candidates):
        if b in pages:
            a, b = b, a
        if a in pages and b not in checked:
            outlet = leads[b][0]
            if not outlet.stopped and outlet.requests < PER_HOST:
                links[a][b] = rank
    result, outlets, covered = [], set(), set()
    for a, b in matches:
        # Don't spend a reserved third read on an event for which we
        # already hold a third candidate matching both accounts.
        if a in covered or b in covered or partners.get(a, set()) & partners.get(b, set()):
            continue
        choices = links[a].keys() & links[b].keys()
        for k in sorted(choices, key=lambda k: (links[a][k]+links[b][k], k)):
            host = leads[k][0]
            if host in outlets or host in (leads[a][0], leads[b][0]):
                continue
            if any(tokens(leads[k][2]) == tokens(leads[q][2]) for q in (a, b)):
                continue
            result.append((a, k))
            outlets.add(host)
            covered.update((a, b))
            break
        if len(result) == 2:
            break
    return result


def spread_events(candidates, labels):
    """Spend the first reads on different events. Keep all other pairs as backups."""
    terms = [specific(tokens(label)) for label in labels]
    primary, other, used = [], [], set()
    # The pairs are already strongest-first. A group sharing two anchors
    # competes for one early slot. Never use these clues as evidence.
    for a, b in candidates:
        anchors = terms[a] & terms[b]
        if len(anchors) < 2 or len(anchors & used) >= 2:
            other.append((a, b))
            continue
        primary.append((a, b))
        used.update(anchors)
    return primary + other


def specialist_leads(pairs, leads, desks):
    """Try two distinct developments from any specialist desks in this scan."""
    if not desks or len(pairs) <= 4:
        return pairs
    terms = [specific(tokens(label)) for _, _, label in leads]
    outlets = {leads[i][0] for pair in pairs[:4] for i in pair}
    seen = set().union(*(terms[a] & terms[b] for a, b in pairs[:4]))
    priority = []
    for i, (a, b) in enumerate(pairs[4:], 4):
        sites = {leads[a][0], leads[b][0]}
        if len(sites) != 2 or sites & outlets or not any(site.section in desks for site in sites):
            continue
        common = terms[a] & terms[b]
        if (len(common) < 3 or terms[a] == terms[b] or len(common & seen) >= 2
                or len(common - ACTIONS - OCCASIONS) < 2):
            continue
        outlets.update(sites)
        seen.update(common)
        priority.append(i)
        if len(priority) == 2:
            break
    return pairs[:4] + [pairs[i] for i in priority] + [
        pair for i, pair in enumerate(pairs[4:], 4) if i not in priority]


def prioritize_reads(pairs, labels, pages, seeds, paired=None):
    """Complete a promising unpaired report before opening two new pages.

    Only the other outlet's observed link can be promoted. Prefer a close
    match including a specific subject, not a person plus a generic verb.
    Keep lower-confidence leads behind new pairs for breadth.
    """
    if not pages:
        return pairs
    if paired is None:
        _, paired = read_matches(pages)
    context = {}
    for i, page in pages.items():
        if i not in paired:
            text = page["heading"] + " " + " ".join(page["lines"][:6])
            terms = specific(tokens(text))
            details = specific(tokens(" ".join(w for w in text.split() if w.islower())))
            context[i] = (terms, details - OCCASIONS - ACTIONS, tokens(page["heading"]))

    initial, confirm, new, other = [], [], [], []
    promoted = set()
    for pair in pairs:
        a, b = pair
        if b in pages:
            a, b = b, a
        if a not in pages:
            new.append(pair)
            continue
        if a in seeds:
            initial.append(pair)
            continue
        if a in context and a not in promoted and len(promoted) < 2:
            terms, details, heading = context[a]
            lead = tokens(labels[b])
            if lead != heading and len(terms & lead) >= 3 and details & lead:
                promoted.add(a)
                confirm.append(pair)
                continue
        other.append(pair)
    return initial + confirm + new + other


def follow_up_matches(pairs, labels, pages, paired=None):
    """Move up to two close alternative leads forward for unpaired reports.

    May only reorder already eligible reads. A new outlet must share at
    least three details with the actual lead or heading, including two
    details beyond names. The full text must still pass event matching.
    """
    if not pages or len(pairs) <= 4:
        return pairs
    if paired is None:
        _, paired = read_matches(pages)
    selected, seen = [], set()
    for i, (a, b) in enumerate(pairs):
        if b in pages:
            a, b = b, a
        if a not in pages or b in pages or a in paired or a in seen:
            continue
        source = pages[a]["heading"] + " " + pages[a]["lines"][0]
        terms = specific(tokens(source) & tokens(labels[b]))
        details = specific(tokens(" ".join(w for w in source.split() if w.islower())))
        if (len(terms) < 3 or len(terms & details) < 2 or
                tokens(pages[a]["heading"]) == tokens(labels[b])):
            continue
        seen.add(a)
        if i >= 4:
            selected.append(i)
        if len(seen) == 2:
            break
    return pairs[:4] + [pairs[i] for i in selected] + [
        p for i, p in enumerate(pairs[4:], 4) if i not in selected]


def balance_national(pairs, leads, national, reads):
    """Move up to two promising local matches forward after the top world leads.

    Prefer countries with fewer reads so far. Never create a match from a
    country name, share an outlet, or use section labels as article evidence.
    """
    if not national or len(pairs) <= 2:
        return pairs
    best = {}
    for rank, (a, b) in enumerate(pairs):
        left, right = leads[a], leads[b]
        code = national.get(left[0].section)
        if not code or code != national.get(right[0].section) or code in best:
            continue
        shared = specific(tokens(left[2]) & tokens(right[2]))
        if len(shared) >= 2 and tokens(left[2]) != tokens(right[2]):
            best[code] = rank
    choose = sorted(best, key=lambda code: (reads[code], best[code]))[:2]
    priority = [best[code] for code in choose if best[code] >= 2]
    return pairs[:2] + [pairs[i] for i in priority] + [
        pair for i, pair in enumerate(pairs[2:], 2) if i not in priority]


def issuer_seeds(leads):
    """Try a few dated releases even if no newsroom uses the agency's title."""
    if len({p for p, _, _ in leads}) < 2:
        return []
    by_site = defaultdict(list)
    for index, (site, _, _) in enumerate(leads):
        if site.section in feeds.FEEDS:
            by_site[site].append(index)
    # Each issuer gets a turn before a second item from the same feed.
    return [items[n] for n in range(2) for items in by_site.values() if n < len(items)][:8]


def newsroom_seeds(leads, candidates):
    """Probe one side of a few weak matches. Only the article can confirm them."""
    paired = {i for a, b in candidates if leads[a][0] is not leads[b][0] for i in (a, b)}
    hits = defaultdict(list)
    for i, (site, _, label) in enumerate(leads):
        if i not in paired and site.section not in feeds.FEEDS:
            for term in specific(tokens(label)):
                if len(term) >= 8:
                    hits[term].append(i)
    selected = {}
    for term in sorted(hits, key=lambda t: (len(hits[t]), -len(t), t)):
        indexes = hits[term]
        if 2 <= len(indexes) <= 4 and len({leads[i][0] for i in indexes}) >= 2:
            for i in indexes:
                site = leads[i][0]
                if site not in selected:
                    selected[site] = i
                    break
        if len(selected) == 4:
            break
    return list(selected.values())


def defer_old_indexes(pairs, leads, pages):
    """Give alternative publishers first use of the remaining read budget.

    Two dated but expired articles and no usable reads can signal an archive.
    Retain those links as fallbacks and resume normal priority after a hit.
    """
    current, deferred = [], []
    for pair in pairs:
        pending = (leads[i][0].counts for i in pair if i not in pages)
        stale = any(c["outside_window"] >= 2 and not c["read"] for c in pending)
        (deferred if stale else current).append(pair)
    return current + deferred


def discover(request):
    now = dt.datetime.fromisoformat(request["now"].replace("Z", "+00:00"))
    if now.tzinfo is None:
        raise ValueError("Missing time zone")
    now = now.astimezone(dt.timezone.utc)
    sections, hosts = request["sections"], request["domains"]
    if not (2 <= len(sections) <= 64 and 1 <= len(hosts) <= 100):
        raise ValueError("Invalid section batch")
    desks = request.get("desks", [])
    desk_hosts = request.get("desk_domains", [])
    if len(desks) > 64 or len(desk_hosts) > 64:
        raise ValueError("Invalid specialist batch")
    sections, hosts = sections + desks, hosts + desk_hosts
    previous = follow_up_index(request.get("previous", []))
    budget = 144 if desks else MAX_ARTICLES
    deadline = time.monotonic() + HORIZON
    sites = [Publisher(url, hosts, deadline) for url in sections]
    if len({p.host for p in sites}) != len(sites):
        raise ValueError("Repeated publisher host")
    prior = set(request.get("exclude", []))
    used = set(request.get("exclude_keys", []))
    pages, checked = {}, set()
    national = request.get("national", {})
    if (not isinstance(national, dict) or
            any(url not in sections or not isinstance(code, str) or not re.fullmatch("[A-Z]{2}", code)
                for url, code in national.items())):
        raise ValueError("Unknown national section")
    reads = Counter()
    with ThreadPoolExecutor(max_workers=12) as pool:
        list(pool.map(lambda site: site.load(now), sites))
        leads = [(p, url, label) for p in sites for url, label in p.links.items() if url not in prior
                 and hashlib.sha256(url.encode()).hexdigest() not in used]
        labels = [label for _, _, label in leads]
        outlets = [p.host for p, _, _ in leads]
        candidates = overlaps(labels, outlets=outlets)
        seeds = issuer_seeds(leads) + newsroom_seeds(leads, candidates)
        follow_ups = follow_up_seeds(leads, previous)
        # Try an assortment of publishers. Later waves reuse good pages and
        # seek alternatives if an outlet was inaccessible on the first wave.
        while len(checked) < budget and time.monotonic() < deadline:
            wave = {}
            # Reserve a few reads for outlets without an obvious headline match.
            # A follow-up can use the verified text to find a matching story
            # on a different index even if the original labels had no overlap.
            # Up to four focused cross-scan reads per wave. A hint cannot
            # authorise a URL, override a stop or supply a result or pair.
            for i in follow_ups + seeds:
                site = leads[i][0]
                if (i not in checked and site not in wave and not site.stopped and
                        site.requests < PER_HOST and len(checked) + len(wave) < budget):
                    wave[site] = i
                    if len(wave) >= 4:
                        break

            relationships = read_matches(pages)
            reserve = third_accounts(leads, pages, checked, candidates, relationships)
            usable = [(a,b) for a,b in candidates if leads[a][0] is not leads[b][0]
                      and any(i not in checked for i in (a,b))
                      and all(i in pages or (i not in checked and not leads[i][0].stopped
                              and leads[i][0].requests < PER_HOST) for i in (a,b))]
            ordered = prioritize_reads(spread_events(usable, labels), labels, pages, seeds, relationships[1])
            ordered = follow_up_matches(ordered, labels, pages, relationships[1])
            if not checked:
                ordered = specialist_leads(ordered, leads, set(desks))
            queue = reserve + balance_national(ordered, leads, national, reads)
            for a, b in defer_old_indexes(queue, leads, pages):
                if leads[a][0] is leads[b][0]:
                    continue
                if any(i in checked and i not in pages for i in (a, b)):
                    continue
                need = [i for i in (a, b) if i not in checked and i not in wave.values()]
                if not checked and any(i in wave.values() for i in (a, b)):
                    continue
                if not need or len(checked) + len(wave) + len(need) > budget:
                    continue
                if any(leads[i][0].stopped or leads[i][0].requests >= PER_HOST or
                       leads[i][0] in wave for i in need):
                    continue
                for i in need:
                    wave[leads[i][0]] = i
                if len(wave) >= 20:
                    break
            if not wave:
                break
            jobs = {i: pool.submit(p.read, leads[i][1], now) for p, i in wave.items()}
            before = len(pages)
            for i, job in jobs.items():
                checked.add(i)
                if code := national.get(leads[i][0].section):
                    reads[code] += 1
                page = job.result()
                if page:
                    pages[i] = page
            if len(pages) > before and len(checked) < budget:
                candidates = overlaps(labels, pages, outlets)
    rows = list(pages.values())
    pairs = event_pairs(rows)
    # Keep failed reads out of an immediate recovery too. Only the caller's
    # in-memory discovery state uses these fingerprints, never the news feed.
    attempted = [hashlib.sha256(leads[i][1].encode()).hexdigest() for i in sorted(checked)]
    return {"pages": rows, "pairs": pairs, "checked": len(checked), "attempted_keys": attempted,
            "sites": [{"section": p.section, "counts": dict(p.counts),
                       "stopped": p.stopped or "leads" not in p.counts} for p in sites]}


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--match-only"]:
            # Only previously validated text. No network activity or disk cache.
            data = json.loads(sys.stdin.buffer.read(6_000_000).decode("utf-8"))
            split = data["fresh"]
            if not (1 <= split <= 144 and 1 <= len(data["rows"]) - split <= 144):
                raise ValueError("Invalid matching batch")
            result = [(a, b) for a, b in event_pairs(data["rows"]) if a < split <= b]
        else:
            data = json.loads(sys.stdin.buffer.read(512_000).decode("utf-8"))
            result = discover(data)
        sys.stdout.write(json.dumps(result, ensure_ascii=True))
    except Exception:
        sys.exit("Publisher discovery could not be completed.")
