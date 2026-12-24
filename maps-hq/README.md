# MAPS HQ

A game map of your real work. Your repos are buildings in a city around your HQ pin, your clients are
districts with a fixer, and every marker is a fact WorkspaceHQ already knows: a Brief row, a quest, an open
scope item, a red build. Click one, read why it is there, press the one verb, and the app opens right there.

It has **no points of its own**. Rank, XP and streak are read from WorkspaceHQ's scan; a district's progress is
a fact (scope items done, buildings standing clean), never a "found" tick. Original look only: no assets,
names or map art from any game or map site.

Your Claude Code sessions walk the same map ("The crew" below), and a few things can be done right from a card.

Phase P1 of the spec ("Surface" layer: ops). Depths (backlog lit by held clears), Sky (goals) and Kūro (Claude
in the map) come next, each after the previous one is used.

## How it runs

The map is served by WorkspaceHQ's local bridge on `127.0.0.1:47821` under `/world/` (`dashboard/world-routes.js`).
Nothing goes to a cloud.

**From the app:** press **MAPS HQ** at the bottom of the WorkspaceHQ sidebar (or Ctrl+K, "Open MAPS HQ"). It opens in
its own window. The first press, and the first one after an update that changed the map, builds it on the spot
(`dashboard/world-window.js`; it needs Node.js with npm on the PATH). If a build fails, `data/world/build.log` says why.

**In a browser instead** (the same map, by hand):

```bash
cd maps-hq && npm install && npm run build   # writes maps-hq/dist, which the bridge serves
node tools/world-url.mjs                     # (from the repo root) prints your map's address, once
```

Open that address and bookmark it. The key is in the URL fragment (`#k=…`), which a browser never sends to a
server; the page moves it into its own storage and strips it from the address bar, so a copied link or a
screenshot never carries it. `/world/state` and `/world/open` refuse any call without it.

`npm run dev` (port 5178) always shows an **invented** city (`src/world/fixture.ts`), never your data.

## Your pins (by hand for now)

`data/world/pins.json` (gitignored). Without it your HQ sits on a placeholder city centre and every repo
lands in the Atelier, the Outskirts (dormant) or its own client district (from your delivery list).

```jsonc
{ "v": 1,
  "hq": { "lng": 0.0, "lat": 0.0, "label": "Studio" },
  "districts": [
    { "id": "acme", "name": "Acme", "kind": "client",          // client | studio | atelier
      "fixer": { "lng": 0.0, "lat": 0.0, "label": "Acme office" }, // the client's real address, set by you
      "projects": ["acme-site", "acme-app"] }                     // project ids from the scan
  ] }
```

## What is on the map

| Marker | Job | From |
|---|---|---|
| diamond | **Contract**: a top Brief row, or a red quest | Brief, quests |
| flame (red) | **Fire**: red build, secrets in plain text, failed deploy, CI red, a session waiting on a tool | Brief senses, build quests |
| circle | **Errand**: orange and yellow quests, lower Brief rows | quests, Brief overflow |
| square | **Commission**: an open item on a client's scope list | delivery |
| bolt | **Quick win**: the daily top 3 pick | scan |
| shield | Fixer (a client's real address) | your pins |
| arch (cyan) | HQ | your pins |

Buildings: height is risk (red build, dirty tree, unpushed work, secrets, open quests; 0 to 10), dashed outline
is a dirty tree, dark red is a red build, low and dark is dormant. Cyan is only you and Claude; red is only Fires and red
Contracts. Never on the map: anything from Money or Security, paths, remotes, branch names, commit subjects.

Without `at`, a district sits on a ring 800 m around HQ. With `at`, it stands on that real street.

## The crew (Live wire)

Every Claude Code session is a small hooded figure at the foot of its repo's building; one outside your scanned
projects stands at HQ. What it is doing has its own pose, prop and movement:

| State | Figure |
|---|---|
| waiting for a yes or no | an arm waving, a brass `!` |
| asked you something | a speech bubble with `?` |
| thinking, reading, typing | beads rising, an open book, a desk with a lit screen |
| running a command, testing | running with the wind behind, a bubbling flask |
| turn finished, quiet | a planted flag, asleep |

Dots with a number under a figure are its helpers (subagents). Switch it on once, from the repo root:
`node tools/live-wire.mjs`. Until then the legend says so.

- **When one waits:** its building lights up with a ring at its foot, the radar pings, and one line appears under WHAT
  NEEDS YOU with **Go there**. The camera never moves by itself. **Sound** (legend, off by default) adds one short tone.
- **Its card:** what it is doing, since when, its helpers. **Review and approve** approves nothing here: WorkspaceHQ shows
  the exact command in its own window and only your yes there lets it run. **Deny** is sent at once. A question is
  answered in its terminal.
- **From the other cards:** Set aside (a Brief row), Mark done (a quest), Open workspace (a repo).

The page asks `GET /world/crew` and is held until something changes, one request at a time, never while the tab is hidden
(so no sound then either). After errors it waits 2 s, then longer, up to 30 s; after three misses the figures fade and the
legend says why. The dev page plays an invented crew on a 60 second loop.

## Map providers

One switchboard, from the repo root. It writes `data/world/providers.json` (gitignored); reload the map, no rebuild.

```bash
node tools/world-providers.mjs                    # what is plugged in, what else there is
node tools/world-providers.mjs key google         # asks for the key; it is never printed or put in the shell history
node tools/world-providers.mjs use google-hybrid
node tools/world-providers.mjs test               # one real request, with the same Referer the map page sends
```

| Basemap | Needs |
|---|---|
| `openfreemap` (default) | nothing, open data |
| `google-satellite`, `google-hybrid`, `google-roadmap` | a Google key with the **Map Tiles API** |
| `google-3d` | the same Google key |
| `maptiler`, `protomaps` | their key |
| `pmtiles` | `url https://….pmtiles` |
| `custom` | `custom style\|raster https://… [extra host …]` |
| `none` | nothing, no outside request at all |

The page's CSP names only the hosts of the basemap in use, and only that basemap's key goes to the page. The key does
reach the browser (tiles are fetched from there), so limit it at the provider. A refused key or a used-up quota shows
the provider's reason on the map.

**Google key:** API restriction = Map Tiles API only. Website restriction = `http://127.0.0.1:47821/*`; Google's docs do
not promise website restrictions for this API, so run `test` after adding it and drop it if refused. Cap the 2D tile
quota per day in the console: 3,000 a day stays under the 100,000 free tiles a month (December 2026 price list).

**Google 3D city (`google-3d`):** Photorealistic 3D Tiles, every building as Google photographed it, with the districts as
a brass wash and the repos as see-through beacons. It only shows buildings where Google has them, and Google's coverage
table lists no 3D tiles for Algeria (checked 2026-12-22): expect flat pictures there, and open the spot in Google Earth
before paying for it. It is billed per root request (about one per page load), so cap that quota too. If Google refuses,
the map says why and draws its own city.

How: deck.gl's `Tile3DLayer` inside MapLibre's own GL context (`src/map/google3d.ts`), loaded only when chosen. Google's
heights start at the ellipsoid (Bordj is about 900 m up), so the street height at HQ is read off the mesh and the whole
tileset is lowered by it; the root request, the one that is billed, is still made once per page load. Draco (Google's mesh
compression) is bundled in `vendor/draco` (Apache-2.0); the page's script policy gains `'wasm-unsafe-eval'` only with this
basemap, never an outside script. deck.gl 9.4 still reads `map.transform`, which MapLibre 6 dropped; `google3d.ts` gives it
the two numbers it needs.

Google Places content is not used: its terms tie it to Google's own maps.

### Real ground, open data (the default)

With nothing set up the map shows the real place around HQ, from open data and without a key:

| What | From | Licence |
|---|---|---|
| Streets, street names, shops, schools, mosques, peaks | OpenFreeMap (OpenStreetMap) | ODbL |
| Building footprints | Overture Maps (OpenStreetMap, Google Open Buildings, Microsoft) | ODbL |
| Relief, land in 3D, brass contour lines | Terrain Tiles on AWS (Tilezen: SRTM, GMTED2010 and others) | open, credit shown |

Each repo moves into the nearest free real building to its plot, and its height still means risk. Most footprints have no
known height: those are estimated by size and the map says so. The hosts of these three see which area you look at,
nothing else. `ground city` brings the drawn city back; `use none` makes no outside request at all. Over Google's tiles the
relief stays off (its terms), the buildings stay.

Buildings are read live at each load, 2 km around HQ. To start faster, work offline or cover more, save a copy:

```bash
node tools/world-buildings.mjs --km 2             # around the HQ in data/world/pins.json
```

### Add a provider

One entry in `dashboard/world-providers.js` (what it needs, its hosts) and one case in `src/providers/basemaps.ts`
(settings in, MapLibre style out). A test fails if one side is missing. In `npm run dev` the bridge is not there: use
`.env.local` (see `.env.example`).

## Code map

```
src/world/types.ts     the /world/state shape (mirror of dashboard/world-project.js)
src/world/model.ts     the city: districts, sticky plots, buildings, jobs, legend (pure, tested)
src/world/source.ts    key handling, /world/state, /world/open, fixture in dev (tested)
src/world/fixture.ts   the invented city
src/providers/         the basemap plugs, Google session and credit line, which plug is in use (tested)
src/world/real.ts      real footprints and seating each repo in one (pure, tested)
src/map/style.ts       Arcanum basemap styles (OpenMapTiles and Protomaps schemas)
src/world/ground.ts    the city's own ground: plateau, contours, ring road, avenues, walls, streets, fabric, lit floors (pure, tested)
src/map/MapView.tsx    ground + districts, extruded buildings, painted district names, DOM markers
src/hud/Hud.tsx        rank, the Brief board, legend, selection card
src/world/crew.ts      the crew: shape, checks, who stands where, what is lit, the words (pure, tested)
src/world/crewPoll.ts  the long poll: a pure state machine and its runner (tested)
src/world/crewDemo.ts  the invented crew; useCrew.ts picks it or the bridge
src/world/act.ts       /world/answer and /world/act, each result as one line (tested)
src/map/crewSprites.ts the figures, fixed SVG templates; crewMarkers.ts keeps them on the map, changing only what changed
src/hud/Crew.tsx       the waiting lines, legend group, session card, sound; Act.tsx the act buttons; crew.css every movement
src/hud/Radar.tsx      SVG radar around the camera
```

`npm test` (vitest), `npm run typecheck`, `npm run build`. Bridge side: `node --test dashboard/world-routes.test.mjs dashboard/world-providers.test.mjs`.

## Repo layout

Lives in WorkspaceHQ for now. To make it its own repo later: `git subtree split -P maps-hq -b maps-hq-split`,
push that branch to the new repo, then `git rm -r maps-hq && git submodule add <url> maps-hq`.
Fonts: Cinzel (SIL OFL 1.1, `public/fonts/OFL-Cinzel.txt`), the same files the Lantern look ships.
