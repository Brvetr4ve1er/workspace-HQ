'use strict';
// Collect — which kind of link this is, and what Collect honestly does with it. Pure: no network.
// States: supported | limited | authorization-required | unavailable. A platform page is never read here (its pages
// need a login or run on scripts); the Bridge's "Find the best version" in the owner's own browser is the way for those.
// A plain file on a platform's file host (i.redd.it/x.jpg, 64.media.tumblr.com/x.gif) is still a direct link.
const { parseUrl } = require('./url-safety');
const { MEDIA_EXTENSIONS } = require('./sniff');
const { extOf } = require('./html-scan');

const SOURCES = Object.freeze({
  direct:    { id: 'direct',    label: 'Direct media link', state: 'supported' },
  webpage:   { id: 'webpage',   label: 'Public web page',   state: 'limited' },
  tumblr:    { id: 'tumblr',    label: 'Tumblr',            state: 'authorization-required' },
  reddit:    { id: 'reddit',    label: 'Reddit',            state: 'authorization-required' },
  instagram: { id: 'instagram', label: 'Instagram',         state: 'unavailable' },
  facebook:  { id: 'facebook',  label: 'Facebook',          state: 'unavailable' },
  tiktok:    { id: 'tiktok',    label: 'TikTok',            state: 'unavailable' },
  x:         { id: 'x',         label: 'X',                 state: 'unavailable' },
  youtube:   { id: 'youtube',   label: 'YouTube',           state: 'unavailable' },
});

// What the owner can do next, per source. The words never promise more than the code does.
const NEXT = Object.freeze({
  direct: 'Look, then Save the file.',
  webpage: 'Look reads this one page only, without running its scripts. Save one file at a time.',
  tumblr: 'Open the post in your browser and use the Bridge’s Find the best version, or paste the file’s own link (64.media.tumblr.com/…).',
  reddit: 'Open the post in your browser and use the Bridge’s Find the best version, or paste the file’s own link (i.redd.it/…).',
  instagram: 'Open the post in your browser and use the Bridge’s Find the best version.',
  facebook: 'Open the post in your browser and use the Bridge’s Find the best version.',
  tiktok: 'Open the video in your browser and use the Bridge’s Find the best version.',
  x: 'Open the post in your browser and use the Bridge’s Find the best version, or paste the picture’s own link.',
  youtube: 'Open the video in your browser. Collect does not take videos from YouTube.',
});

const HOST_RULES = [
  { source: 'tumblr',    test: (h) => h === 'tumblr.com' || h.endsWith('.tumblr.com') },
  { source: 'reddit',    test: (h) => h === 'reddit.com' || h.endsWith('.reddit.com') || h === 'redd.it' || h.endsWith('.redd.it') },
  { source: 'instagram', test: (h) => h === 'instagram.com' || h.endsWith('.instagram.com') || h.endsWith('.cdninstagram.com') },
  { source: 'facebook',  test: (h) => h === 'facebook.com' || h.endsWith('.facebook.com') || h === 'fb.com' || h === 'fb.watch' || h.endsWith('.fbcdn.net') },
  { source: 'youtube',   test: (h) => h === 'youtube.com' || h.endsWith('.youtube.com') || h === 'youtu.be' },
  { source: 'x',         test: (h) => h === 'x.com' || h.endsWith('.x.com') || h === 'twitter.com' || h.endsWith('.twitter.com') || h === 't.co' },
  { source: 'tiktok',    test: (h) => h === 'tiktok.com' || h.endsWith('.tiktok.com') },
];

// Returns { url, host, source, looksDirect, ext }. Throws UmcError(INVALID_URL | UNSUPPORTED_SCHEME) for bad input.
function detect(input, opts) {
  const url = parseUrl(input, opts);
  const host = url.hostname.toLowerCase();
  const ext = extOf(url.pathname);
  const looksDirect = MEDIA_EXTENSIONS.has(ext);
  let source = 'webpage';
  for (const r of HOST_RULES) if (r.test(host)) { source = r.source; break; }
  // YouTube never: a file link there is a stream, not a file the site offers.
  if (looksDirect && source !== 'youtube') source = 'direct';
  return { url: url.href, host, source, looksDirect, ext };
}

function capability(id) { const c = SOURCES[id] || SOURCES.webpage; return { id: c.id, label: c.label, state: c.state }; }
function nextFor(id) { return NEXT[id] || NEXT.webpage; }

module.exports = { SOURCES, detect, capability, nextFor };
