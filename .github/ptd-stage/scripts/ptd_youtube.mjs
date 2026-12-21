// Every YouTube publication path starts here. These are editorial selections,
// not a third-party certification or a claim that every statement is accurate.
export const MIN_VIEWS = 1000;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const HOUR = 3_600_000;
const publisher = new Map();
// Add a publisher only after checking its official youtube.com/channel/<ID>.
// The ID is the trust anchor. Unexpected renames also require review.
for (const [id, name, group] of [
  ['UCiMPkzrVSCEDm3TatvdVylw', 'International Energy Agency', 'energy'],
  ['UCVkvBnRm7TfaLDiuG9_mm7Q', 'Hitachi Energy', 'energy'],
  ['UC6yKylYBunWCgqY4s-mqZCg', 'GE Vernova', 'energy'],
  ['UCnpqjEw2RHDBNVGDe8pI7tw', 'Schneider Electric', 'energy'],
  ['UCF7vz2IAPNHv7BKTiFC9Xhw', 'Eaton', 'energy'],
  ['UCat6ytkua99k4zl7SptL66w', 'NationalGridUS', 'energy'],
  ['UCeyBtBFEsycQNxCpvC5lzPA', 'IEEEorg', 'technical'],
  ['UCMOqf8ab-42UUQIdVoKwjlQ', 'Practical Engineering', 'technical'],
  ['UCHuiy8bXnmK5nisYHUd1J5g', 'NVIDIA', 'technical'],
  ['UCEBb1b_L6zDS3xTUrIALZOw', 'MIT OpenCourseWare', 'education'],
  ['UCLA_DiR1FfKNvjuUpBHmylQ', 'NASA', 'education'],
  ['UCsooa4yRKGN_zEE8iknghZA', 'TED-Ed', 'education'],
  ['UC16niRr50-MSBwiO3YDb3RA', 'BBC News', 'news'],
  ['UChqUTb7kYRX8-EiaN3XFrSQ', 'Reuters', 'news'],
  ['UC52X5wxOL_s5yw0dQk7NtgA', 'Associated Press', 'news'],
  ['UC6ZFN9Tx6xh-skXCuRHCDpQ', 'PBS NewsHour', 'news'],
  ['UCUMZ7gohGI9HcU9VNsr2FJQ', 'Bloomberg Originals', 'business'],
  ['UCIALMKvObZNtJ6AmdCLP7Lg', 'Bloomberg Television', 'business'],
  ['UCvJJ_dzjViJCoLf5uKUTwoA', 'CNBC', 'business']
]) {
  if (!/^UC[\w-]{22}$/.test(id) || publisher.has(id)) throw Error('Invalid publisher configuration');
  publisher.set(id, {name, group});
}
export const CHANNEL_IDS = Object.freeze([...publisher.keys()]);
const tidy = s => typeof s === 'string' ? s.replace(/\s+/g,' ').trim() : '';
const watch = id => 'https://www.youtube.com/watch?v=' + id;
const validId = id => typeof id === 'string' && VIDEO_ID.test(id);
function matches(id, name) {
  const source = publisher.get(id);
  return !!source && tidy(name).toLowerCase() === source.name.toLowerCase();
}
function time(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(s)) return NaN;
  const t = Date.parse(s);
  // Date.parse normalizes impossible dates like February 31.
  return Number.isFinite(t) && new Date(t).toISOString().slice(0,19) === s.slice(0,19) ? t : NaN;
}

// Only call with a videos.list response. Search results, RSS, stored records and
// channel-wide totals cannot establish a video's eligibility.
export function qualify(item, now = Date.now(), hours = Infinity) {
  const {id, snippet:s, status, statistics} = item || {};
  if (!validId(id) || !matches(s?.channelId, s?.channelTitle) || !tidy(s.title)) return null;
  if (status?.privacyStatus !== 'public' || status.uploadStatus !== 'processed' ||
      status.embeddable !== true || s.liveBroadcastContent !== 'none') return null;
  const count = statistics?.viewCount;
  if (typeof count !== 'string' || !/^(0|[1-9]\d{0,19})$/.test(count)) return null;
  const views = BigInt(count);
  if (views < BigInt(MIN_VIEWS) || views > 18446744073709551615n) return null;
  const published = time(s.publishedAt);
  if (!(published <= now && now - published <= hours * HOUR)) return null;
  return {
    id, channel_id:s.channelId, channel:tidy(s.channelTitle), title:tidy(s.title),
    description:tidy(s.description).slice(0,2200), url:watch(id),
    published_at:new Date(published).toISOString(), group:publisher.get(s.channelId).group,
    // Store the eligibility decision, never a stale live view counter.
    min_views_met:MIN_VIEWS, verified_at:new Date(now).toISOString()
  };
}

export function approvalFields(v) {
  return {channel_id:v.channel_id, min_views_met:v.min_views_met, verified_at:v.verified_at};
}

// Integrity check for just-generated, first-party records, never an alternative
// to videos.list for a new selection. Archived editorial drafts are rechecked.
export function checkedLink(v, now = Date.now()) {
  const id = v?.video_id ?? v?.id ?? v?.videoId;
  const checked = time(v?.verified_at);
  return validId(id) && v.url === watch(id) && !!tidy(v.title) &&
    matches(v.channel_id, v.channel ?? v.publisher) && v.min_views_met === MIN_VIEWS &&
    checked <= now && now - checked <= HOUR;
}

const chunks = (a, n) => Array.from({length:Math.ceil(a.length/n)}, (_,i) => a.slice(i*n,(i+1)*n));
const warning = reason => console.warn('::warning::PTD YouTube verification ' + reason + '. Unverified videos skipped.');
function client({key = process.env.YOUTUBE_API_KEY, request = globalThis.fetch, strict = false} = {}) {
  key = key?.trim();
  if (!key) {
    warning('unavailable (missing YOUTUBE_API_KEY)');
    return null;
  }
  let blocked = false;
  return async (method, params) => {
    if (blocked) return [];
    const url = new URL('https://www.googleapis.com/youtube/v3/' + method);
    url.search = new URLSearchParams(params).toString();
    // Never expose the API key in a URL, logs, exception text, feed or cache.
    try {
      const response = await request(url.href, {
        headers:{'X-Goog-Api-Key':key}, signal:AbortSignal.timeout(12000), redirect:'error'
      });
      if (!response.ok) {
        if ([401,403,429].includes(response.status)) blocked = true;
        if(strict)throw Error('incomplete');
        warning('failed for ' + method + ' (HTTP ' + Number(response.status) + ')');
        return [];
      }
      const data = await response.json();
      if (!Array.isArray(data?.items) || data.error) throw Error('Invalid YouTube response');
      return data.items;
    } catch {
      if(strict)throw Error('Incomplete YouTube response from '+method+'. Kept the previous publication.');
      warning('unavailable for ' + method);
      return [];
    }
  };
}

async function details(api, candidates, hours = Infinity) {
  const approved = new Map();
  for (const ids of chunks([...candidates.keys()], 50)) {
    const rows = await api('videos', {
      part:'snippet,status,statistics', id:ids.join(','),
      fields:'items(id,snippet(title,description,channelId,channelTitle,publishedAt,liveBroadcastContent),status(privacyStatus,uploadStatus,embeddable),statistics(viewCount))'
    });
    for (const row of rows) {
      if (!ids.includes(row?.id)) continue;
      const expected = candidates.get(row.id);
      if (expected && expected !== row.snippet?.channelId) continue;
      const selected = qualify(row, Date.now(), hours);
      if (selected) approved.set(row.id, selected);
    }
  }
  return [...approved.values()];
}

// Discovery uses the official uploads playlist for each pinned channel. Previously
// listed IDs are also eligible for a fresh check, even on busy channels.
export async function recentVideos(hours, priorIds = [], options, priorHours = hours) {
  if (!Number.isFinite(hours) || hours <= 0) throw Error('Invalid YouTube lookback');
  const api = client(options);
  if (!api) return [];
  const candidates = new Map();
  for (const ids of chunks(CHANNEL_IDS, 50)) {
    const channels = await api('channels', {
      part:'snippet,contentDetails', id:ids.join(','), maxResults:50,
      fields:'items(id,snippet(title),contentDetails(relatedPlaylists(uploads)))'
    });
    const playlists = new Map();
    for (const c of channels) {
      const uploads = c?.contentDetails?.relatedPlaylists?.uploads;
      if (!ids.includes(c?.id) || !matches(c.id,c.snippet?.title) || !/^[\w-]{10,64}$/.test(uploads || '')) continue;
      playlists.set(c.id,uploads);
    }
    if(options?.strict&&!playlists.size)throw Error('No approved channel playlists could be verified.');
    const missing = ids.filter(id => !playlists.has(id));
    if (missing.length) console.warn('YouTube channels unavailable or renamed, skipping: ' + missing.join(', '));
    for (const group of chunks([...playlists], 4)) {
      const results = await Promise.all(group.map(([,playlistId]) => api('playlistItems', {
        part:'contentDetails', playlistId, maxResults:50,
        fields:'items(contentDetails(videoId,videoPublishedAt))'
      })));
      for (const [index,rows] of results.entries()) {
        const [channelId] = group[index];
        for (const row of rows) {
          const {videoId,videoPublishedAt} = row?.contentDetails || {};
          if (!validId(videoId) || Date.now()-time(videoPublishedAt) > hours*HOUR) continue;
          candidates.set(videoId,channelId);
        }
      }
    }
  }
  for (const id of priorIds.slice(0, 100)) {
    if (validId(id) && !candidates.has(id)) candidates.set(id, null);
  }
  const videos = await details(api, candidates, hours);
  console.log('YouTube: ' + videos.length + '/' + candidates.size +
    ' candidates met the approved publisher, availability, date and ' + MIN_VIEWS + '-view checks before topic filtering.');
  return videos.sort((a,b)=>Date.parse(b.published_at)-Date.parse(a.published_at));
}

function link(v) {
  return {video_id:v.id, title:v.title, channel:v.channel, url:v.url,
    published_at:v.published_at, ...approvalFields(v)};
}

export async function relatedVideo(query, score, minimum, used = new Set(), options) {
  const api = client(options);
  if (!api || !tidy(query)) return null;
  const hits = await api('search', {part:'snippet', type:'video', q:tidy(query).slice(0,250),
    maxResults:50, safeSearch:'strict', relevanceLanguage:'en', videoEmbeddable:'true',
    fields:'items(id(videoId),snippet(channelId))'});
  const candidates = new Map();
  for (const hit of hits) {
    const id = hit?.id?.videoId, channel = hit?.snippet?.channelId;
    if (validId(id) && publisher.has(channel) && !used.has(id)) candidates.set(id,channel);
  }
  const matched = (await details(api,candidates))
    .map(v => ({v,match:score(v.title)}))
    .filter(x=>Number.isFinite(x.match) && x.match >= minimum)
    .sort((a,b)=>b.match-a.match);
  return matched.length ? {...link(matched[0].v), match_score:+matched[0].match.toFixed(2)} : null;
}

// Recheck manually approved drafts by video ID. Never copy an arbitrary stored
// URL into a page or silently swap in a different video or a changed title.
export async function recheckDraft(draft, options) {
  if (!validId(draft?.video_id) || draft.url !== watch(draft.video_id)) return null;
  const api = client(options);
  if (!api) return null;
  const [v] = await details(api,new Map([[draft.video_id,draft.channel_id || null]]));
  return v && tidy(draft.title) === v.title && matches(v.channel_id,draft.channel) ? link(v) : null;
}
