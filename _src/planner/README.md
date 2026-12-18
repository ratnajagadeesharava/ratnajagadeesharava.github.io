# Planner

A true-to-scale 3D flat planner built with three.js 0.187 (WebGPU renderer with WebGL 2 fallback), Vite 8 and strict TypeScript. It ships at `/planner/` on the portfolio site.

## Run

```
npm i
npm run dev      # dev server (DEV-only window.__planner debug hook)
npm test         # vitest
npm run build    # production build + gzip budget check
```

Append `?webgl` to the URL to force the WebGL 2 backend.

## Output

`npm run build` writes to `<repo>/planner/` (`base: '/planner/'`, `emptyOutDir: true`). Commit that folder; GitHub Pages serves it. Nothing in the output starts with `_` or `.` (Jekyll would drop it). The pages carry `noindex` and are not listed in `sitemap.xml`.

## Play

| Key / input | Action |
| --- | --- |
| C | Drive mode: a car-like body you steer through the plan (cursor, WASD or arrow keys; on touch, drag a finger) |
| N | Switch the look between Day and Evening |
| Click a door | Open or close it (Top, Orbit and Walk, and while driving), in any flat |
| E | Open or close the door ahead in Walk (or click or tap a door at the centre dot). Walking into a closed door opens it |
| Esc | Leave Drive or Walk, or stop a route |

- **Body presets:** person (600 x 450), tray (750 x 450), wheelchair (700 x 1100), vacuum (350 x 350). A carried piece can also be the body.
- **The drive rule:** the car and routes collide with exactly the solids the fit check uses. An overlapping car never moves: press Reset or change the body.
- **Doors and fronts:** doors swing open when clicked, in any view. A door that would meet the car stops at it. An open leaf still stands in the room, so the car, Walk and routes go round it. Wardrobe and cupboard fronts (hinged, sliding, drawers) have an Open state in the panel. Open state is session-only and never saved in a layout.
- **Routes:** pick a start and an end, then the body. Each result is one of: a tick (passes), "tight turn - may need care", or a cross (blocked). Play walks the body along the route. A result computed for an older layout is discarded and the route is re-checked after any change.
- **Day / Evening:** Evening switches on ceiling lights and piece glow. The choice is stored in `localStorage` (`planner.mood`), apart from layouts, and the panel theme follows it.
- **Phones:** a bar at the bottom of the view switches Top, Orbit, Walk and Drive in one tap, and the controls fold down when Walk or Drive starts (tap the handle to bring them back). Walk: left thumb moves, drag on the right to look, tap a door to open it. Drive: drag a finger where the body should go; Drive starting centres the view on it.
- **Where am I:** in Walk and while driving, a label at the top names the room, naming the flat ("Flat 3 · Bedroom I") or, on the shared parts, the corridor, lift lobby, staircase or lift.
- Routes, fronts, glow and material are saved in the layout (v2). v1 layouts and files still load and re-export as v2.

## The F006 page

`/planner/f006/` (`f006/index.html`, entry `src/pages/f006.ts`) runs the same app on F006 alone (`src/plan/f006.ts`), with its own saved plans: layouts are kept under `planner.f006`, apart from the floor page's `planner.v1`, and checked against F006's rooms and walls. A file imported from the floor page keeps only the pieces whose footprint centre lies inside F006; the rest are left out and named ("Left out 2 pieces outside this plan: …"), and wall colours and floors F006 does not have are dropped. It has no lift, so no Moving day; Walk and Drive start inside its main door. The floor page links to it from the foot of Layouts. Both pages are `noindex` and built by the same `npm run build`.

## The whole floor

The floor page plans the whole typical floor: the corridor, the lift lobby, the lifts, the staircases and shafts, and all eight flats, each traced from the brochure drawing and named as it prints its rooms. The flats are numbered 1 to 8, shown in Top and Orbit and in the where-am-I label ("Flat 5 · Living / Dining"); the numbers are public. The core (lift cars, staircases, shafts, voids, the corridor) carries its brochure names in the view. The plan is built in `src/plan/floor/` (flats in `large.ts` and `small.ts`, placed by `place.ts`; the core in `core.ts`) and is part of the floor page's initial bundle (the F006 page does not load it).

- **Start in:** a picker at the top of the view chooses the flat Walk starts in and Top and Orbit frame (and the room Add piece falls back to). Drive is unaffected: it starts at the lift lobby. The choice is remembered in `localStorage` (`planner.startFlat`); `?flat=N` (1 to 8) overrides it and is saved as the new choice. After a pick the picker lets go of focus, so the arrow keys walk again.
- **Walk opens doors:** in Walk, walking into a closed door opens it, head-on or at a slant (a walk along the wall past it does not); E, or a click or tap on a door at the centre dot, opens or closes it. The corridor and every flat's doors work the same. A door that meets a piece or the car stops at it and says so, naming the flat ("Flat 5 · Living / Dining door can only open 60°").
- **Lights and sun follow you:** in Evening the ceiling lights are on in the rooms near you (the flat you are in first, at most 12 point lights), and the sun's shadow box moves to the flat you are in, so the whole floor is lit without every flat being drawn lit at once.
- **Staircases:** the flights and the mid landing are solid to the fit check, Walk, Drive and routes (a piece there is flagged "on the stairs"); the floor at the stair door, at least 900 mm deep, is open.
- **Moving day:** needs a lift; it checks that a piece fits the lift car and the corridor on the way to your flat. A plan without a lift (F006) says so.
- **Draw calls (measured):** Orbit 42, Top 27 (shadow and AO passes included; `window.__plannerStats` in dev). Floors merge per finish, walls into one mesh, door leaves are instanced.
- **Mode full is retired:** there is one build now. The old local-only `full` mode, `dev:full` / `build:full` and `dist-full/` are gone, as is the old `src/context/floor.ts` (kept only as the test fixture `test/fixtures/brochure-floor.ts`).

## Bundle size (gzip)

`scripts/check-budget.mjs` runs after the build. For each page it sums the JS that page's HTML references (initial load), warns above 350 KB and exits 1 above 450 KB. It also fails the build if any term of the git-ignored `reference/forbidden.txt` (when present) is found in the output. Sizes are gzip level 9; lazy chunks are reported separately. Budgets: initial at most 350 KB per page, the `play` (drive) chunk at most 40 KB.

| Page | Initial JS | gzip |
| --- | --- | --- |
| `planner/index.html` (the floor) | main 278.5 KB + entry (the floor plan) 6.5 KB | 285.0 KB |
| `planner/f006/index.html` (F006) | main 278.5 KB + f006 1.9 KB | 280.5 KB |

| Lazy chunk | gzip |
| --- | --- |
| ao | 5.1 KB |
| drive (play) | 5.8 KB |
| walk | 4.0 KB |
| routes | 5.1 KB |
| route.worker | 3.7 KB |
| sweep | 0.8 KB |
| io | 0.9 KB |

## Privacy rules

Public in the repo: the whole floor's geometry as numbers, the flat numbers 1 to 8, the name F006 (its page at `/planner/f006/`), and the design and plan docs.

Never in the repo: the brochure image, the owner's own flat code, and any building, block, floor or address identifier. These live only in the git-ignored `_src/planner/reference/` folder, which is never committed (`git ls-files _src/planner/reference` must be empty). Before committing, run the forbidden-term check on the staged diff (`reference/forbidden.txt` holds the terms) and expect no hits; `check-budget.mjs` fails the build if a term appears in the output.
