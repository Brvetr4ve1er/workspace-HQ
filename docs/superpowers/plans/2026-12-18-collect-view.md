# Collect: a view inside Cosmos (one stage, one view)

Date 2026-12-18. Lane: frontend, plus the `meta:` edits named below (announced in HANDOFF first). Started from main @ 68aa2fa. Owner request: "rebuild it as a Collect view in Cosmos" (the standalone Universal Media Collector of 2026-10-10, JARVIS PR #2 and workspace-hq PR #1, both built for renderers that are gone).

## What the owner gets

Cosmos (key 0) gains a second sub-view beside Feed: **Collect**. The owner pastes a page or file link and presses Look. The app reads that ONE page (or that one file), lists the pictures and videos it really exposes (type read from the first bytes, size and pixel size when the file says them, how each was found), shows previews for the first images, and offers Save on each row. Save keeps ONE file per click, exactly like a Bridge grab: it lands in `Downloads/WorkspaceHQ/grabs/<site>/` and then in Cosmos as a clip through the existing `cosmos.js addClip` (the same front door as `POST /library/grab`), so it shows on the Feed with the clipped tag. Platform pages that need a login (Instagram, Facebook, TikTok, X, YouTube) are not read; Collect says so and names the approved path the owner already has: the Bridge's "Find the best version" in the browser. Tumblr and Reddit pages say an official API would be needed and is not connected.

## Freeze rule

A view inside an existing space (Cosmos), one stage. It carries an act mark: `collect-save` (act, only after main reports the file saved) beside the arrival mark `collect` (open). The use report (`node tools/use-report.mjs`) reads the owner's `data/` and could not be read in this session (cloud container, no owner data): the owner runs it before the next stage. The view is deleted if it has fewer than 3 uses in 14 days; there is no next stage planned.

## The one new network surface (stated before any code)

Until now the app never fetched a URL: the Bridge fetched in the browser and the app only accepted a file the browser had saved. Collect is the first outbound fetch the app owns. It exists only while the owner presses Look, Preview or Save on this view, and it is fenced:

- http and https only; no user or password in the link; local names (`localhost`, `.local`, `.internal`, `.lan`, `.home.arpa`, bare names) refused.
- Every address a name resolves to must be public: loopback, private, link-local, carrier NAT, multicast, reserved, documentation and cloud-metadata ranges refused for IPv4 and IPv6, including IPv4-mapped, NAT64 and 6to4 forms. A name with one private address is refused outright.
- The socket connects to the address that was checked (the lookup is pinned), so a name cannot answer public for the check and private for the connection.
- Redirects are followed by hand, at most 5, each hop checked again; https to http is refused.
- Header timeout 15 s, idle body timeout 20 s, page read capped at 5 MB, one page per Look, at most 200 candidates, at most 24 probed (16 KB ranged reads) within 12 s, previews capped at 3 MB and raster-only, a Save capped at 64 MB (the clip limit).
- robots.txt is honoured for page reads (always on; there is no setting).
- An honest User-Agent: `WorkspaceHQ-Collect/1.0 (local desktop app)`. No cookies, no stored credentials, no platform spoofing, no proxy rotation, no scripts run.
- At most 2 connections per host, 30 Looks, 400 previews and 60 Saves an hour.

Nothing else in the app changes its network behaviour; nothing is fetched at boot or in the background.

## Build

Main side (all new files; `main.js` gets ONE init line):

- `dashboard/collect/` (CommonJS, no dependency): `errors.js` (taxonomy: INVALID_URL, UNSUPPORTED_SCHEME, UNSUPPORTED_SOURCE, AUTHORIZATION_REQUIRED, ACCESS_DENIED, RATE_LIMITED, ROBOTS_OR_POLICY_BLOCK, NO_MEDIA_FOUND, PARTIAL_RESULTS, UNSUPPORTED_MEDIA, NETWORK_TIMEOUT, SOURCE_UNAVAILABLE, FILE_TOO_LARGE, CANCELLED; plain words and a next step each), `url-safety.js`, `net.js`, `sniff.js` (type from bytes, pixel size from the header), `html-scan.js` (a bounded tag scanner written here, no parser dependency: img, srcset, picture/source, video, audio, poster, linked media files, Open Graph, Twitter cards, JSON-LD media objects; script bodies are skipped except JSON-LD, which is parsed as data), `robots.js`, `sources.js` (who answers what: direct file, public page, and the platform boundaries), `resolve.js` (link → candidates), `names.js` (the Bridge's own file-naming rule from `browser-bridge/grab-rules.js`, then the extension the bytes say).
- `dashboard/collect.js` (IO + IPC): `init({ ipcMain, getWin, grabRoot, addClip })`. Three channels, main window only (`main-gate.js` `fromMain`). The renderer never receives a media URL: it gets candidate ids; main keeps the last Look's candidates.
- The same `grabRoot` and `addClip` that `grab-routes.setDeps` already receives.

Renderer side (`dashboard-v5/`):

- `src/live/catalog.mjs` SUBS: `cosmos: [['feed','Feed'], ['collect','Collect']]`; the static copy in `dashboard/cast-modes.js` gets the same row (the parity test pins it).
- `src/logic/collect.js` (mixin, state `clc`), `src/logic/collect-view.mjs` (pure shaping), `src/vals/collect.js` (ONE key `clcv`), `src/tpl/collect.tpl.js` (joined in `tpl/cosmos.tpl.js`). The Feed fragment's outer condition moves from `v.cosmos` to `clcv.feedOn` (true on Cosmos unless the sub is Collect).
- Marks `collect` (open, once per arrival) and `collect-save` (act, only on a save main reports ok) in `dashboard/use-log.js` SURFACES; `cast-modes.js` SURFACE_TARGETS gains `collect: 'cosmos/collect'` (`collect-save` absent on purpose: a Save happens on the Collect view, which `collect` already proves a visit to).
- `dashboard/preload.js`: `collect: { scan, preview, save }`. `dashboard-v5/tools/fake-preload.js`: an invented answer (example.test pages, generated images). Selftest states, a cdp scenario file `tools/cdp-collect.mjs` registered in `cdp-gate.mjs`.

Channels (IPC-CONTRACT rows written before the handlers):

| `window.hq` method | Channel | Args | Returns |
|---|---|---|---|
| `collect.scan(url)` | `hq:collect:scan` | `{ url }` | `{ page, source, capability, title, candidates:[…], skipped, warnings, next, error }` |
| `collect.preview(id)` | `hq:collect:preview` | `{ id }` | `{ dataUrl }` or `{ error }` |
| `collect.save(id)` | `hq:collect:save` | `{ id }` | `{ ok:true, name, site, cosmos }` or `{ error }` |

## Not built (on purpose)

No queue, no pause/resume, no Save all or select-all (the owner's 2026-11-08 rule: one save per click, no grab-all). No audio (Cosmos keeps pictures and videos only; audio links are counted, not offered). No settings pane: the folder is the Bridge's grab folder, robots.txt is always honoured. No library of its own: the Feed is the library. No OAuth or platform API, no logged-in reading, no MCP tool, no new space. Nothing in `collector/`, `schema/`, `spellbook/`, `run-pipeline.ps1`, `data/` shapes or the vault.

## Tests and gates

`dashboard/collect-*.test.mjs` (picked up by the gate's `dashboard/*.test.mjs`): the address guard (every blocked range, mapped forms, a redirect to a private address, https→http), the tag scanner on fixtures (srcset, picture, JSON-LD, metadata, a script body that writes an img tag is NOT read), type from bytes, robots, the resolver against a loopback fixture server, the save path (lands inside the grab folder only, never overwrites, refuses an HTML page and a manifest, caps size, calls addClip with the saved file), the IPC gate (palette window refused), the hourly limits. Renderer: logic and view tests, selftest states, cdp scenarios `collect-look`, `collect-save`, `collect-refused`, `collect-platform`, `collect-feed-unchanged`. Goldens re-recorded only through `golden-diff.mjs`, attributed to the new key `clcv`, the moved Feed condition and the new fragment. Then `node tools/gates.mjs` once, with its table kept.

## Owner steps

1. Run `node tools/use-report.mjs` (the freeze rule's read before a stage).
2. Pull, restart with `tools\rollback.ps1 v5`, open Cosmos, choose Collect, paste a public page with pictures, press Look, then Save one row; find it on the Feed with the clipped tag.
3. Paste an Instagram post link once to see the honest refusal.

## Open questions (defaults are built in)

- Previews load automatically for the first 12 images under 1.5 MB. Prefer a Preview button only?
- A Save whose file landed in Downloads while Cosmos had no folder yet says "saved to Downloads, set Cosmos up to keep it" (the Bridge's behaviour). Fine?
- robots.txt is always honoured for page reads; there is no switch. Fine?

## As built (2026-12-18, stamp 2026-12-18.batch13)

- Error taxonomy gained three codes: `BUSY` (a Look or Save is already running), `LIMIT` (the hour's cap), `NOT_KEPT` (a real media file Cosmos would not keep as a clip). `RATE_LIMITED` stays for a site's own 429.
- A Save is written as `<name>.part` with an exclusive create, then hard-linked to a free final name (copy with no-overwrite where a link is refused) and the part removed. A rename was not used because it can replace a file that appeared in the meantime. A symlinked site folder is refused.
- KEPT types are exactly what Cosmos keeps as a clip (png, jpeg, gif, webp, mp4, quicktime, webm). Collect is stricter than `cosmos/clips.mjs` sniff, which takes any ftyp box as MP4 (so an AVIF or HEIC would pass there). That looseness is pre-existing and was left alone; a parity test pins Collect ⊆ Cosmos.
- The fake preload's invented page lives on `page.example`, not `example.test`.
- The three open questions shipped with their defaults (automatic previews for the first 12 images under 1.5 MB, the no-folder words, robots.txt always honoured).
- `SURFACE_TARGETS` gains `collect` only, as planned; the pins in `cast-modes.test.mjs`, `use-counts.test.mjs` and `use-log.test.mjs` were updated with it.
