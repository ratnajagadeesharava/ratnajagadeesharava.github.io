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

`npm run build` writes to `<repo>/planner/` (`base: '/planner/'`, `emptyOutDir: true`). Commit that folder; GitHub Pages serves it. Nothing in the output starts with `_` or `.` (Jekyll would drop it). The page carries `noindex` and is not listed in `sitemap.xml`.

## Play

| Key / input | Action |
| --- | --- |
| C | Drive mode: a car-like body you steer through the plan (cursor, WASD or arrow keys; on touch, drag a finger) |
| N | Switch the look between Day and Evening |
| Click a door | Open or close it (Top, Orbit and Walk, and while driving) |
| E | Open or close the door ahead in Walk (walking into a closed door says so) |
| Esc | Leave Drive or Walk, or stop a route |

- **Body presets:** person (600 x 450), tray (750 x 450), wheelchair (700 x 1100), vacuum (350 x 350). A carried piece can also be the body.
- **The drive rule:** the car and routes collide with exactly the solids the fit check uses. An overlapping car never moves: press Reset or change the body.
- **Doors and fronts:** doors swing open when clicked, in any view. A door that would meet the car stops at it. An open leaf still stands in the room, so the car, Walk and routes go round it. Wardrobe and cupboard fronts (hinged, sliding, drawers) have an Open state in the panel. Open state is session-only and never saved in a layout.
- **Routes:** pick a start and an end, then the body. Each result is one of: a tick (passes), "tight turn - may need care", or a cross (blocked). Play walks the body along the route. A result computed for an older layout is discarded and the route is re-checked after any change.
- **Day / Evening:** Evening switches on ceiling lights and piece glow. The choice is stored in `localStorage` (`planner.mood`), apart from layouts, and the panel theme follows it.
- **Phones:** a bar at the bottom of the view switches Top, Orbit, Walk and Drive in one tap, and the controls fold down when Walk or Drive starts (tap the handle to bring them back). Walk: left thumb moves, drag on the right to look, tap a door to open it. Drive: drag a finger where the body should go; Drive starting centres the view on it.
- **Where am I:** in Walk and while driving, a label at the top names the room, or on the rest of the floor the corridor, lift lobby, staircase, lift or another flat.
- Routes, fronts, glow and material are saved in the layout (v2). v1 layouts and files still load and re-export as v2.

## The F006 page

`/planner/f006/` (`f006/index.html`, entry `src/pages/f006.ts`) runs the same app on F006 alone (`src/plan/f006.ts`). Its layouts are saved under `planner.f006`, apart from the floor page's `planner.v1`, and checked against F006's rooms and walls. It has no lift, so no Moving day; Walk and Drive start inside its main door. The floor page links to it from the foot of Layouts.

## Complete floor

The complete floor (the corridor, every flat, the stairwells and the lifts) is in `src/context/floor.ts` and loads as a lazy chunk in every build. Walk and Drive cross it: out of the main door, along the corridor and into the other flats (their doorways have no leaves). Moving day uses it to check that your pieces fit the lifts and corridors on the way in.

The flats' numbers are local only: the git-ignored `reference/flat-labels.ts` maps each flat's key to its number, and only mode "full" reads it. The public build names the other flats "Another flat".

```
npm run dev:full       # dev server on port 5180, with the flat numbers
npm run build:full     # builds to dist-full/ (git-ignored)
npm run preview:full   # serves dist-full/
```

## Bundle size (gzip)

`scripts/check-budget.mjs` runs after the build. For each page (`planner/index.html`, `planner/f006/index.html`) it sums the JS that page's HTML references (initial load), warns above 350 KB and exits 1 above 450 KB. It also fails the build if the local flat labels, or any term of the git-ignored `reference/forbidden.txt` (when present), are found in the output. Sizes are gzip level 9. Lazy chunks are reported separately. Budgets: initial at most 350 KB, the `play` (drive) chunk at most 40 KB.

| Chunk | Kind | gzip |
| --- | --- | --- |
| index | initial | 271.9 KB |
| ao | lazy | 5.1 KB |
| drive (play) | lazy | 5.5 KB |
| walk | lazy | 3.2 KB |
| routes | lazy | 4.7 KB |
| route.worker | lazy | 3.7 KB |
| sweep | lazy | 0.8 KB |
| io | lazy | 0.7 KB |
| world | lazy | 0.7 KB |

## Privacy rules

In the public repo: the floor plan's room geometry as numbers, the generic "flat 8" position of the unit on a typical-floor plan, and the design/plan docs.

Not in the public repo: the brochure image and any building, block, floor or address identifier. These live in the git-ignored `_src/planner/reference/` folder, which is never committed. Before committing, run `git grep -n -i -f _src/planner/reference/forbidden.txt` and expect no hits.

The complete floor's geometry is public (the owner's decision, 2026-12-18); the flats' numbers are not. They live only in `_src/planner/reference/flat-labels.ts`, and `check-budget.mjs` fails the public build if they or a forbidden term appear. `git ls-files _src/planner/reference` must be empty.
