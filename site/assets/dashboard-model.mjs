// Campaign, clip and earnings rules shared by the browser and the Worker.
export const CAMPAIGN_TYPES = { clipping:'Clipping', ugc:'Original UGC', sound:'Sound campaign', logo:'Logo campaign', theme_page:'Theme page campaign' };
export class InputError extends Error {}
export const PLATFORMS = { tiktok: 'TikTok', instagram: 'Instagram Reels', youtube: 'YouTube Shorts', facebook: 'Facebook' };
export const nowSeconds = () => Math.floor(Date.now() / 1000);
export const latestSnapshot = (state, id) => state.snapshots.filter(s => s.clipId === id).reverse().sort((a,b) => b.at-a.at)[0];
export const clipEarnings = (state, id) => state.snapshots.filter(s => s.clipId === id).reduce((n,s) => n+s.credit, 0);
export const campaignSpend = (state, id) => state.clips.filter(c => c.campaignId === id).reduce((n,c) => n+clipEarnings(state,c.id),0);
export const isOpen = (campaign, now = nowSeconds()) => campaign.status === 'published' && campaign.startsAt <= now && campaign.endsAt > now;
export function nextCheck(state, clip) {
  const campaign = state.campaigns.find(c => c.id === clip.campaignId);
  if (clip.status !== 'approved' || !isOpen(campaign)) return null;
  return (latestSnapshot(state,clip.id)?.at ?? clip.approvedAt) + campaign.interval*3600;
}
export function cleanText(value, min, max, label) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < min || text.length > max) throw new InputError(`${label} must be ${min}–${max} characters.`);
  return text;
}
export function httpsUrl(value, message) {
  let url;
  try { url = new URL(value); } catch { throw new InputError(message); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || String(value).length > 2048) throw new InputError(message);
  return url;
}
// Returns one canonical URL per video, so the same clip cannot be submitted twice through link variants.
export function validatePost(value, platform) {
  const url = httpsUrl(value, 'Use the full public HTTPS link to your posted clip.');
  const host = url.hostname.toLowerCase().replace(/^(www|m)\./,''), path = url.pathname;
  let match;
  if (platform === 'tiktok' && host === 'tiktok.com' && (match = /^\/(@[^/]+)\/video\/(\d+)\/?$/.exec(path))) return `https://www.tiktok.com/${match[1].toLowerCase()}/video/${match[2]}`;
  if (platform === 'instagram' && host === 'instagram.com' && (match = /^\/(?:reel|p)\/([A-Za-z0-9_-]+)\/?$/.exec(path))) return `https://www.instagram.com/reel/${match[1]}/`;
  if (platform === 'youtube') {
    const id = host === 'youtu.be' ? path.slice(1).replace(/\/$/,'') : host !== 'youtube.com' ? '' : path === '/watch' ? url.searchParams.get('v') : /^\/shorts\/([^/]+)\/?$/.exec(path)?.[1];
    if (/^[A-Za-z0-9_-]+$/.test(id || '')) return `https://www.youtube.com/watch?v=${id}`;
  }
  if (platform === 'facebook') {
    if (host === 'fb.watch' && (match = /^\/([A-Za-z0-9_-]+)\/?$/.exec(path))) return `https://fb.watch/${match[1]}/`;
    if (host === 'facebook.com') {
      const id = /^\/watch\/?$/.test(path) ? url.searchParams.get('v') : /^\/(?:reel|[\w.]+\/videos(?:\/[^/]+)?)\/(\d+)\/?$/.exec(path)?.[1];
      if (/^\d+$/.test(id || '')) return `https://www.facebook.com/watch/?v=${id}`;
      if ((match = /^\/share\/(r|v)\/([A-Za-z0-9_-]+)\/?$/.exec(path))) return `https://www.facebook.com/share/${match[1]}/${match[2]}/`;
    }
  }
  throw new InputError(`Use a posted ${PLATFORMS[platform] || 'social'} video link, rather than a profile link.`);
}
// The only place earnings are calculated. All money is integer paisa.
export function creditFor({ observed, eligible, previous, rate, cap, budget, earned, spend }) {
  if (!Number.isSafeInteger(observed) || !Number.isSafeInteger(eligible) || observed < 0 || eligible < 0 || observed > 1e10 || eligible > observed) throw new InputError('Enter whole view counts. Eligible views cannot exceed observed views.');
  // BigInt keeps paisa exact even for large cumulative counts and rates.
  const value = BigInt(eligible)*BigInt(rate)/1000n;
  const unpaid = (value < BigInt(cap) ? Number(value) : cap) - earned;
  const correction = eligible < previous;
  const credit = correction ? Math.min(0,unpaid) : Math.max(0,Math.min(unpaid,budget-spend));
  return { delta: eligible-previous, credit, correction, capped: !correction && BigInt(earned+credit) < value };
}
export function previewCredit(state, clip, observed, eligible) {
  if (clip.status !== 'approved') throw new InputError('Approve the clip before recording views.');
  return creditFor({ observed, eligible, previous: latestSnapshot(state,clip.id)?.eligible ?? 0, rate: clip.rate, cap: clip.cap,
    budget: state.campaigns.find(c => c.id === clip.campaignId).budget, earned: clipEarnings(state,clip.id), spend: campaignSpend(state,clip.campaignId) });
}
export function validateCampaign(input) {
  const oneOf = (value, options, label) => { if (!options.includes(value)) throw new InputError(`Choose a valid ${label}.`); return value; };
  const platforms = [...new Set(Array.isArray(input.platforms) ? input.platforms : [])];
  if (!platforms.length || platforms.some(p => !Object.hasOwn(PLATFORMS,p))) throw new InputError('Choose at least one platform.');
  const { rate, cap, budget, interval, startsAt, endsAt } = input;
  if (![rate,cap,budget].every(n => Number.isSafeInteger(n) && n > 0 && n <= 1e10) || budget < cap) throw new InputError('Set positive reward amounts. The campaign budget must cover at least one clip cap.');
  if (!Number.isInteger(interval) || interval < 1 || interval > 168) throw new InputError('Choose a valid hour interval.');
  if (!Number.isSafeInteger(startsAt) || !Number.isSafeInteger(endsAt) || endsAt <= startsAt) throw new InputError('The end date must be on or after the start date.');
  return {
    title: cleanText(input.title,3,180,'Title'), brand: cleanText(input.brand,2,160,'Brand name'), category: cleanText(input.category,2,80,'Category'),
    brief: cleanText(input.brief,1,20000,'Brief'), rules: cleanText(input.rules,1,4000,'Content requirements'),
    type: oneOf(input.type,Object.keys(CAMPAIGN_TYPES),'campaign type'), status: oneOf(input.status,['draft','published','paused','ended','archived'],'status'),
    art: oneOf(input.art,['energy','podcast','music'],'cover'), assets: input.assets ? httpsUrl(input.assets,'Source assets must use an HTTPS link.').href : null,
    platforms, rate, cap, budget, interval, startsAt, endsAt,
  };
}
