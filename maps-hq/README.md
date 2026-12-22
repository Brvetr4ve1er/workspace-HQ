# MAPS HQ

A game map of your real work. Your repos are buildings in a city around your HQ pin, your clients are
districts with a fixer, and every marker is a fact WorkspaceHQ already knows: a Brief row, a quest, an open
scope item, a red build. Click one, read why it is there, press the one verb, and the app opens right there.

It has **no points of its own**. Rank, XP and streak are read from WorkspaceHQ's scan; a district's progress is
a fact (scope items done, buildings standing clean), never a "found" tick. Original look only: no assets,
names or map art from any game or map site.

Phase P1 of the spec ("Surface" layer: ops). Depths (backlog lit by held clears), Sky (goals) and Kūro (Claude
in the map) come next, each after the previous one is used.

## How it runs

The map is served by WorkspaceHQ's local bridge on `127.0.0.1:47821` under `/world/` (`dashboard/world-routes.js`).
Nothing goes to a cloud.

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
      "at": { "lng": 0.0, "lat": 0.0 },                          // optional: where the district really stands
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
is a dirty tree, dark red is a red build, low and dark is dormant. Cyan is only you; red is only Fires and red
Contracts. Never on the map: anything from Money or Security, paths, remotes, branch names, commit subjects.

Without `at`, a district sits on a ring 800 m around HQ. With `at`, it stands on that real street, which matters
once Google's real city is under it.

## The real city (Google Photorealistic 3D Tiles)

Set a Google Maps Platform key and the drawn city steps aside: every real building, as Google photographed it,
with your districts as a brass wash, your repos as see-through beacons and the job markers on top. Google's terms
are kept in code: no other basemap under it, the Google logo and data credits on screen, nothing cached.

Setup (Google Cloud Console, once):

1. A project with billing on. Google bills 3D Tiles per root request (about one per page load); check the
   current price and free allowance on the Map Tiles API pricing page, and set a daily cap under
   *APIs & Services > Map Tiles API > Quotas* so a bug can never run up a bill.
2. *APIs & Services > Library*: enable **Map Tiles API** (nothing else is needed).
3. *Credentials > Create credentials > API key*. Restrict it:
   *Website restrictions*: `http://127.0.0.1:47821/*` (and `http://localhost:5178/*` if you use `npm run dev`);
   *API restrictions*: Map Tiles API only.
4. `maps-hq/.env.local` (gitignored): `VITE_GOOGLE_MAPS_KEY=<the key>`, then `npm run build` in `maps-hq/`.
   Open the map as usual (`node tools/world-url.mjs`).

Where it works: only where Google has 3D coverage (open the spot in Google Earth: if the buildings are 3D there,
they are 3D here). Elsewhere you get Google's terrain with flat imagery, real but not detailed.
If Google refuses the key, the map says why in words and falls back to the drawn city.

How: deck.gl's `Tile3DLayer` drawn inside MapLibre's own GL context (`src/map/google3d.ts`), the work layers
painted over it. The 3D mesh is lowered once by the real ground height under HQ (one 3D pick), so the brass
layers sit on the street instead of floating. Draco (Google's mesh compression) is bundled in `vendor/draco`
(Apache-2.0), so the page keeps its strict script policy: `'self'` plus `'wasm-unsafe-eval'`, no CDN.
deck.gl 9.4 still reads `map.transform`, which MapLibre 6 dropped; `google3d.ts` gives it the two numbers it needs.

## Tiles

Default: OpenFreeMap (free, no key; your viewport's tiles are fetched from their servers). For no outside
requests at all, set `VITE_BASEMAP=none`, or point `VITE_PMTILES_URL` at your own Protomaps `.pmtiles`. The page's
CSP (set by the bridge) allows only those tile hosts. Brass contour lines from a DEM are planned, not built.

## Code map

```
src/world/types.ts     the /world/state shape (mirror of dashboard/world-project.js)
src/world/model.ts     the city: districts, sticky plots, buildings, jobs, legend (pure, tested)
src/world/source.ts    key handling, /world/state, /world/open, fixture in dev (tested)
src/world/fixture.ts   the invented city
src/map/style.ts       Arcanum basemap styles (OpenMapTiles and Protomaps schemas)
src/world/ground.ts    the city's own ground: plateau, contours, ring road, avenues, walls, streets, fabric, lit floors (pure, tested)
src/map/MapView.tsx    ground + districts, extruded buildings, painted district names, DOM markers
src/hud/Hud.tsx        rank, the Brief board, legend, selection card
src/hud/Radar.tsx      SVG radar around the camera
```

`npm test` (vitest), `npm run typecheck`, `npm run build`. Bridge side: `node --test dashboard/world-routes.test.mjs`.

## Repo layout

Lives in WorkspaceHQ for now. To make it its own repo later: `git subtree split -P maps-hq -b maps-hq-split`,
push that branch to the new repo, then `git rm -r maps-hq && git submodule add <url> maps-hq`.
Fonts: Cinzel (SIL OFL 1.1, `public/fonts/OFL-Cinzel.txt`), the same files the Lantern look ships.
