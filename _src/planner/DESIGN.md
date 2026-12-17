# Flat Planner — design

Status: draft, awaiting approval · 2026-12-17

## Intent

The owner of flat 8 on this floor plan (`reference/unit8.png`; the full floor is in `reference/floor-plan.jpg`) wants to plan **furniture placement and wall/floor colours** before moving in. They will enter their **own furniture at its real measured sizes** and check whether it fits. Being exactly to scale is the point. A good-looking render is welcome, but it comes second to accurate measurements.

It lives as a route inside their GitHub Pages portfolio (`ratnajagadeesharava.github.io`). It must be a highly optimised build that uses WebGPU where available.

## Goals

1. A true-to-scale 3D model of flat 8, generated from the room sizes printed on the plan.
2. A furniture tool where you type a name and W × D × H (ft-in or cm) and pick a basic shape and colour. Pieces can be dragged, rotated, duplicated, deleted and locked.
3. Fit feedback: a piece turns red when it overlaps a wall, another piece, or a door's swing zone. Live dimension lines show the clear distance to the nearest wall or piece on each side.
4. Paint any wall face in any colour, one wall at a time or a whole room at once. Change each room's floor finish.
5. Three views: **Top** (orthographic plan), **Orbit** (cut-away dollhouse with the ceiling hidden) and **Walk** (first person at eye height 5'3", with collision against walls).
6. A two-point measuring tape for ad-hoc measurements.
7. Your work is never lost: layouts autosave in the browser. You can keep named layouts ("Plan A", "Plan B"), export and import them as JSON, and save a screenshot as PNG.

## Non-goals

- Photorealism or path tracing.
- Interiors of the other flats.
- A furniture catalogue or brand paint codes. The owner chose real sizes and free colours.
- Accounts, a server, or multi-user editing.
- Cost estimation, electrical or plumbing layers.

## Anti-goals (failure even if it "works")

- **Wrong scale.** If a sofa that wouldn't fit in reality shows as fitting, the tool has failed.
- A heavy or slow page: multi-MB downloads, a laggy drag, a hot laptop at idle.
- Breaking or restyling the existing portfolio pages.

## Constraints

- **Hosting:** GitHub Pages, served from `main`, with no build step on the server. Jekyll is on (there is no `.nojekyll`), so folders starting with `_` are not published.
- **The repo is public.** Everything committed is visible to anyone.
- **Source plan:** a raster image only, with no scale bar and no north arrow. Room interior sizes are labelled and are the source of truth.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | three.js `WebGPURenderer` (auto WebGL2 fallback) + TSL, vanilla TypeScript, Vite | Mature picking, shadows and controls. The geometry is generated procedurally, so there are no model downloads. Moderate bundle size. |
| B | Babylon.js | Solid WebGPU, but 2–3× larger and mostly unused here. |
| C | Raw WebGPU | Smallest, but no fallback and everything has to be hand-built. Too much risk for a few hundred KB. |

React and React Three Fiber are excluded because they add weight with no benefit for a one-screen tool. Approach A was the assistant's recommendation, accepted by the owner, who had asked for "WebGPU, three.js, whatever fits".

## Design

### Site integration
- **Route:** `/planner/`, served from the committed build output in `/planner/` at the repo root.
- **Source:** `/_src/planner/`. It is a Vite + TS project; `npm run build` writes to `../../planner/` with `base: '/planner/'`. The `_` prefix keeps the source out of the published site.
- **`.gitignore`:** `node_modules`, `_src/planner/reference/` (the brochure images stay local), and dev artefacts.
- **Look:** reuses the portfolio's design tokens (dark and light themes, indigo accent, Inter / JetBrains Mono) and its `localStorage` `theme` key, so the theme matches the main site.
- **Privacy (assistant's call; owner can flip):** the page says "Flat planner" with no building, block or flat number. It is `noindex`, left out of `sitemap.xml`, and not linked from the portfolio nav for now. The brochure image is never committed. The plan geometry is committed only as plain numbers.

### Plan data
- `src/plan/unit8.ts` is a typed description of the flat:
  - rooms (name, interior polygon)
  - walls (centre-line segments, thickness)
  - openings (doors and windows: wall, offset, width, height, sill, swing direction)
  - ledge and balcony slabs
- Internal unit is millimetres, everywhere.
- **Calibration:** interior room sizes are taken exactly from the labels. Positions are derived by laying rooms side by side with walls between them, then cross-checked against the image (about 16.4 px/ft in `unit8.png`).
- **Assumed values** (each kept as a named constant):
  - external walls 230 mm, internal walls 115 mm
  - clear ceiling height 2750 mm (9'0")
  - doors: main 1050, bedroom 900, toilet 750 wide, all 2100 high
  - windows: 1200–1500 wide on a 900 sill; ventilators in toilets
  - balcony opening: a 1500-wide French door
- Window and door positions follow the drawing.
- **Geometry is fixed to the brochure (owner's decision).** The plan data is a constant and is not editable in the app. Because brochure sizes are rounded, fit checks show three states:
  - **red:** overlaps something
  - **amber, "tight":** any clearance under 75 mm (3"), with the note "brochure sizes may be off by ~3""
  - **normal:** neither
- **Fixed obstacles (builder-check call):** things the builder installs count in fit checks and dimension lines, exactly like walls:
  - kitchen counter (L, 600 deep, 850 high) and utility sink
  - WC, basin and shower zone in each toilet
  - **structural columns**: the dark squares at room corners, taken as 230 × 450 mm projecting past the wall face unless the drawing shows otherwise
  The striped strips along bedroom walls are the brochure's furniture drawings (wardrobes and curtains), not built-ins, so they are left out. The owner adds their own wardrobes as furniture.
- **Neighbourhood context:** the corridor and the flat-7 / lift-lobby boundary are shown as plain grey massing for orientation only.

### Rendering
- `WebGPURenderer`; three.js falls back to WebGL2 by itself. If neither is available, show a plain message.
- Geometry is generated once from the plan data:
  - walls are extruded with openings cut out, then merged per material
  - each wall **face** is its own paintable group, via a per-face colour attribute or uniform, so repainting needs no geometry rebuild
- **Materials:** `MeshStandardNodeMaterial`. Floor finishes (vitrified tile, wood plank, marble, cement) are **procedural TSL patterns** at real scale (e.g. 600 × 600 tiles), so there are no texture downloads and they stay sharp at any zoom.
- **Lighting:** a hemisphere light plus one directional "sun" with soft shadows (PCF soft, one cascade sized to the flat). There is no north arrow, so the sun angle is a slider.
- **Quality tiers** are chosen automatically:
  - device pixel ratio capped at 2 (1.5 on low tier)
  - shadow map 2048 / 1024
  - ambient occlusion pass on the high tier only
- **Render on demand.** A frame is drawn only when the camera, a piece, or a colour changes, plus a short tail after damping. Idle means zero GPU work.
- **Draw-call budget** under 150: static shell meshes are merged, and furniture uses one mesh per piece with shared geometries per shape type.

### Furniture
- **Shapes:** box, rounded box, cylinder (round table), L-shape (sectional, given two arm lengths), and bed (box with headboard). These are shapes, not catalogue items. Every size is the user's.
- **Input:** accepts `7'`, `7' 2"`, `86"`, `218 cm`, `2180 mm`. It shows both ft-in and cm.
- **Interaction:**
  - drag on the floor plane (pointer events, so mouse and touch both work)
  - rotate in 15° steps, or 90° with **R**
  - optional snap to the nearest wall face
  - arrow keys nudge by 1 cm, Shift + arrow by 10 cm
  - delete, duplicate, lock
- **Collision:** 2D oriented-bounding-box checks against wall footprints, other pieces, and door-swing quarter-circles, with a height check so a low table under a wall-mounted TV unit is allowed. A colliding piece is outlined red, with a short reason ("hits Master bedroom door swing").
- **Dimension lines:** while a piece is selected, show the clear distances on its 4 sides to the nearest wall or piece, in the chosen unit.
- **Room list:** a sidebar panel lists the pieces in each room, plus the room's floor area and free floor area.

### Colours
- A click on a wall face in Orbit or Walk view selects it, and a colour picker applies.
- "Apply to whole room" and "Reset" buttons.
- A recent-colours row.
- Ceiling colour is editable too.
- Each room has a floor-finish dropdown plus a tint.

### State and persistence
- A single serialisable `Layout` object (furniture list, wall colours keyed by stable face ids, floor finishes, sun angle, units) with a `version` field.
- Autosaved to `localStorage`, debounced.
- Named layouts: create, rename, duplicate, delete, switch.
- Export and import JSON; imports are validated and a bad file is rejected with a message.
- Undo / redo (Ctrl+Z / Ctrl+Shift+Z) over layout changes.
- Screenshot: renders the current view to PNG and downloads it.

### Performance budget
- JS ≤ 350 KB gzipped in total; three.js is tree-shaken via `three/webgpu` + `three/tsl` imports.
- No external runtime requests other than the fonts the site already uses.
- First interactive frame under 1.5 s on a mid-range laptop over a fast connection.
- 60 fps while dragging on integrated graphics.
- Build output is hashed, minified, and modern-only (ES2022).
- **If WebGPU and the budget conflict (builder-check call): WebGPU wins.** The owner asked for it by name. Keep the initial bundle lean by lazy-loading the ambient-occlusion pass, Walk mode and the export/import code. If `three/webgpu` alone pushes past the budget, raise it to ≤ 450 KB gzipped and record the measured figure. Do not switch to `WebGLRenderer`.

### Testing
- **Unit tests (Vitest)** for:
  - length parsing and formatting
  - plan geometry: each room's interior size matches its label within ±10 mm
  - collision tests
  - layout serialisation and migration
- **Manual browser check** in the WebGPU path and with forced WebGL2, on desktop and a mobile-sized viewport.

## Left to the builder
- Exact wall coordinates and opening positions, calibrated from `reference/unit8.png` as described above.
- Visual details of the panel UI, within the portfolio's look.
- Procedural pattern parameters for the floor finishes.
