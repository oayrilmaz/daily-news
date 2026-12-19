# PTD Today — PASSKOD visual identity | 2026-12-19

## Installation
This is an overlay update for the **oayrilmaz/daily-news** repository only. Baseline: uploaded 12192026_dailynews.zip, main cdaa86acd51bba1ab07eaca521a18c07ccddde33. PASSKOD source reference: uploaded 12192026_passkod.zip, main 05727b482b54d1435d40ba5036ab25a591ddfd57. The PASSKOD repository does not need any update.

1. In GitHub Desktop select daily-news. Fetch origin and pull if necessary.
2. Check that there are no unrelated local changes. Create a new branch for a preview if the main branch has changed since the supplied snapshot. Do not blindly overwrite newly generated HTML from a newer main.
3. Extract the update ZIP. Copy the contents (including the hidden .github folder) into the root of daily-news. Replace existing files when asked. Do not copy a nested wrapper folder.
4. Review the changed files. Thousands of HTML page edits are expected: each historical article, question, video or share page needs the same shared visual identity. Only minimal identity markup is added to those pages. No existing data or articles are deleted. The two new compact feed-index files are generated from existing public data.
5. Suggested commit summary: Redesign PTD Today with PASSKOD timeline and article sharing
6. Commit and push the intended branch. If working on a preview branch, review before merging to main. GitHub Pages will deploy according to the existing repository settings.
7. Verify the new homepage and a shared news permalink on desktop and mobile after Pages succeeds. Do not manually run paid AI jobs just to test styling.

## Page breakdown
- / — new public timeline with sticky date controls, alternating headlines, six-ray orange OneTouch menu, native scrolling, and public search and date/region/country/subject filters. Global is news + AI scenario intelligence; media and general COSMOS Q&A have dedicated filters.
- /s/<id>/ — source news/video landing page; stable social preview and individual source action; shared reading theme and share sheet. Missing historical share pages have been created without altering source URLs.
- /article.html?u=<url> — restored valid HTML legacy reader for entries in the public feeds; uses exact stable share address when available.
- /articles/*, /ai/* — intelligence article reading surfaces; existing content and evidence qualifiers preserved.
- /media/*, /q/*, /explore/*, /x/* — video and question reading/share surfaces; original links, metadata and source links retained.
- /intelligence.html, /media.html, /groups.html, /room.html, /partners/* and public COSMOS listings — shared black/orange skin, existing content and controls retained.
- /cosmos-next.html and legacy interactive COSMOS surfaces — dark/orange skin applied without changing existing account or application behavior. Sign-in exit link returns to PTD Today.
- /privacy.html, /terms.html, /support.html and COSMOS legal pages — shared visual treatment; policy text not rewritten.
- map-share, summary-share, outlook-share — existing redirect/preview routes preserved; original home query parameters now open intelligence.html. Existing legacy #journey links still open cosmos-original-home.html.
- Experimental PASSKOD 3D lab files are intentionally left alone; they are not part of the new navigation.

## Sharing
Share sheet: exact permanent PTD Today URL; Copy link; device share when supported; LinkedIn; X; WhatsApp; email. PASSKOD copies the link and provides a link to open PASSKOD for a manual Moment. Single sign-on, direct cross-posting and shared billing are NOT implemented. No login required to read/share public content.

## Automation
scripts/ptd_apply_identity.py is idempotent. Four existing publishing workflows call it only on their public outputs before committing. The home workflow also rebuilds the compact historical public scenario index and public source-share lookup. Existing API/model/cadence/allowlist/settings are retained. The legacy stylesheet adapts existing page designs; it does not rebuild their functional components.

## Checks performed on the uploaded snapshot
- JavaScript and Python syntax; YAML parsed.
- All timeline public feed routes resolved to existing static files, including 1,250 historical scenario entries and 128 unique news-share URLs.
- Repeated identity application made zero further page changes.
- Chromium mobile (390x844) and desktop (1440x900): timeline, tabs, filtering/reset, earlier/later date navigation, article click, exact share URL, Clipboard API, LinkedIn share URL, COSMOS question navigation, legacy map/outlook parameter routes, sign-in exit, no page errors in scripted test.
- Representative legacy intelligence, media, policy, source news, groups, room, COSMOS public and sign-in pages checked visually on mobile; no observed horizontal overflow in the tested pages.
- External requests were blocked during offline UI testing. Live GitHub Pages, Cloudflare endpoints, external publisher availability, real share posting, actual sign-in and payment operations are not verified.

## Follow-up, separate from this design update
- The snapshot's newest energy news/intelligence material is December 8, 2026; the page deliberately displays the true dates, not fabricated current news. Verify the automated publishing cadence separately.
- Confirm corporate/legal ownership, privacy/terms wording and correct public business contact details before commercial activation under PASSKOD, LLC.
- Plan Cloudflare identity integration, Stripe/billing, optional follow/notifications and direct PASSKOD publishing separately. Do not reuse payment or account credentials across apps without a reviewed integration.
- No Cloudflare, Stripe, DNS, PASSKOD repo, secrets, model configurations, or API data contracts changed.
