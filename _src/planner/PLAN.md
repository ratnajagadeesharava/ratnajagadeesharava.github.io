# Flat Planner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a true-to-scale 3D furniture and colour planner for flat 8 at `/planner/` on the GitHub Pages portfolio.

**Architecture:** A Vite + TypeScript app lives in `_src/planner/` and builds to `/planner/` at the repo root, where the build output is committed. A typed constant describes the plan. Pure modules handle lengths, fit checking and layout state, and are unit-tested. A three.js `WebGPURenderer` with automatic WebGL2 fallback builds every mesh procedurally from the plan, and renders only when something changes. The UI is plain DOM.

**Tech Stack:** three 0.187 (`three/webgpu`, `three/tsl`, `three/addons`), Vite 8, Vitest 5, TypeScript 5 (strict), Node 26.

**Spec:** `_src/planner/DESIGN.md` (read it first; this plan argues from it).

## Global Constraints

- **Paths:** all source code in `_src/planner/`. The build writes to `<repo>/planner/` with Vite `base: '/planner/'`. Work on git branch `planner` in `E:\portfolio\ratnajagadeesharava.github.io`.
- **Never commit:**
  - `_src/planner/reference/` (the brochure images)
  - `node_modules`
  - any building, block or flat number (the forbidden terms are listed in the git-ignored `_src/planner/reference/forbidden.txt`)
- **Page metadata:** title "Flat planner", `<meta name="robots" content="noindex">`. Do not add the page to `sitemap.xml` or to the portfolio nav.
- **Existing pages:** do not touch `index.html`, `blog.html`, `post.html`, `404.html`, `css/`, `js/` or `data/`.
- **Units:** millimetres are the internal unit everywhere. 1 ft = 304.8 mm.
- **Imports:** three.js comes only from `three/webgpu`, `three/tsl` and `three/addons/...`. Never `WebGLRenderer`.
- **Bundle budget:** JS ≤ 350 KB gzipped on initial load. If `three/webgpu` alone forces it higher, the hard cap is 450 KB and the measured figure goes in `_src/planner/README.md`. Ambient occlusion, Walk mode and the export/import code are lazy-loaded with `import()`.
- **Fit thresholds:** a clearance under 75 mm is `tight`; an overlap is `hit`.
- **Assumed dimensions** (exported constants in `src/plan/constants.ts`):

  | Constant | Value |
  |---|---|
  | `EXT_WALL` | 230 |
  | `INT_WALL` | 115 |
  | `CEILING` | 2750 |
  | `DOOR_MAIN` | 1050 |
  | `DOOR_BED` | 900 |
  | `DOOR_TOILET` | 750 |
  | `DOOR_H` | 2100 |
  | `WINDOW_SILL` | 900 |
  | `FRENCH_W` | 1500 |
  | `COLUMN` | 230 × 450 |
  | `COUNTER_DEPTH` | 600 |
  | `COUNTER_H` | 850 |
  | `EYE_H` | 1600 (5'3") |
  | `TIGHT` | 75 |

- **Theme:** follow the portfolio's theme. Read `localStorage.theme` (`'light' | 'dark'`, else `prefers-color-scheme`) and set `data-theme` on `<html>` before first paint, using the same snippet as `404.html`. Copy the colour tokens from `css/style.css` `:root` and `[data-theme="light"]`. Fonts are Inter and JetBrains Mono, loaded from Google Fonts like the other pages.
- **Draw calls:** under 150. Device pixel ratio capped at 2 (1.5 on the low tier).

## Review Focus

1. **A piece rotated to a non-right angle (e.g. 30°) next to a wall** must be checked using its rotated footprint, not its unrotated box. Test in Task 3.
2. **A piece dragged outside the flat** (into the corridor, or straddling an exterior wall) must be `hit` with reason "outside the flat". Test in Task 3.
3. **Corrupt, old-version or foreign JSON** in `localStorage` or in an imported file must still let the app start on the default layout and show a message. It must never throw a blank page. Test in Task 4.
4. **Ambiguous or invalid length input:**
   - a bare `7` means feet in imperial mode and cm in metric mode
   - `7'2` means 7'2"
   - `5.5 ft` is accepted
   - zero, negative values, and anything over 12 000 mm are rejected with `null`
   Test in Task 1.
5. **A browser without WebGPU** (Firefox, older Safari) must render the same scene on WebGL2, and a browser with neither shows a message. Verify manually in Task 9 with `?webgl` (forces `forceWebGL: true`).

---

### Task 1: Scaffold and length units

**Files:**
- Create: `_src/planner/package.json`, `_src/planner/tsconfig.json`, `_src/planner/vite.config.ts`, `_src/planner/src/units/length.ts`, `_src/planner/test/length.test.ts`
- Modify: `<repo>/.gitignore` (create it if missing) to add `node_modules/`, `_src/planner/reference/` and `_src/planner/dist/`

**Interfaces:**
- Produces:
  - `type Units = 'imperial' | 'metric'`
  - `parseLength(input: string, units: Units): number | null` returns mm
  - `formatLength(mm: number, units: Units): string`
  - `formatBoth(mm: number): string`, e.g. `7' 2" · 218 cm`

**Project setup:**
- `package.json` scripts: `dev` (`vite`), `build` (`vite build && node scripts/check-budget.mjs`), `test` (`vitest run`).
- Pin dependencies: `three@0.187.0`, devDependencies `vite@8.4.4`, `vitest@5.1.2`, `typescript`, `@types/three`.
- `vite.config.ts`: `base: '/planner/'`, `build.outDir: '../../planner'`, `emptyOutDir: true`, `target: 'es2022'`.

- [ ] **Step 1: Write the failing tests** in `test/length.test.ts`:
  - `parseLength("7'", 'imperial')` → `2133.6`
  - `"7' 2\""` and `"7'2"` → `2184.4`
  - `'86"'` → `2184.4`
  - `'218 cm'` → `2180`
  - `'2180 mm'` → `2180`
  - `'5.5 ft'` → `1676.4`
  - `'7'` in imperial → `2133.6`; `'7'` in metric → `70`
  - `''`, `'0'`, `'-3 ft'`, `'abc'`, `'13 m'` → `null`
  - `formatLength(2184.4, 'imperial')` → `7' 2"`
  - `formatLength(2180, 'metric')` → `218 cm`
  - `formatLength(64, 'metric')` → `6.4 cm`
  - `formatLength(1828.8, 'imperial')` → `6' 0"`
- [ ] **Step 2:** Run `npm i` then `npm test`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `length.ts`.**
  - Imperial formatting rounds to the nearest inch; 12" carries over to the next foot.
  - Metric formatting gives whole cm, or one decimal below 10 cm.
  - Accept the unit words `m`, `cm`, `mm`, `ft`, `in`, and the marks `'` and `"`.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with `feat(planner): scaffold and length parsing`.

### Task 2: Plan data for flat 8

**Files:**
- Create: `src/plan/types.ts`, `src/plan/constants.ts`, `src/plan/unit8.ts`, `src/plan/derive.ts`, `test/plan.test.ts`

**Interfaces:**
- Consumes: none
- Produces, in `types.ts`:
  ```ts
  type Vec2 = { x: number; z: number }            // mm; x right, z down as in reference/unit8.png; origin = interior top-left corner of Bedroom-I
  type RoomId = 'living' | 'master' | 'bed1' | 'bed2' | 'kitchen' | 'toiletM' | 'toilet1' | 'toilet2' | 'store' | 'utility' | 'balcony' | 'foyer' | 'passage'
  type FloorFinish = 'tile' | 'wood' | 'marble' | 'cement'
  interface Room { id: RoomId; name: string; label: { a: number; b: number } | null; poly: Vec2[]; floor: FloorFinish }
  interface Wall { id: string; a: Vec2; b: Vec2; thickness: number; height: number; exterior: boolean }
  interface Opening { id: string; wallId: string; kind: 'door' | 'window' | 'french' | 'ventilator'; offset: number; width: number; height: number; sill: number; swing?: { hinge: 'start' | 'end'; into: RoomId } }
  interface Obstacle { id: string; kind: 'counter' | 'sink' | 'wc' | 'basin' | 'shower' | 'column'; room: RoomId; poly: Vec2[]; height: number }
  interface Slab { id: string; kind: 'balcony' | 'ledge'; poly: Vec2[] }
  interface Plan { rooms: Room[]; walls: Wall[]; openings: Opening[]; obstacles: Obstacle[]; slabs: Slab[]; context: Vec2[][]; ceiling: number }
  ```
  - `Opening.offset` is the distance along `a→b` from `wall.a` to the opening's centre.
  - `label` is `null` for areas with no printed size (`foyer`, `passage`).
- Produces, in `derive.ts`:
  - `interface WallFace { id: string; wallId: string; side: 'L' | 'R'; room: RoomId | null }`
    - `id` is `` `${wallId}:${side}` ``; `L` is the left side looking from `a` to `b`
    - `room` is the room that face looks into
  - `wallFaces(plan): WallFace[]`
  - `wallFootprints(plan): { id: string; poly: Vec2[] }[]`: wall rectangles split at door openings, since doors are passable
  - `doorSwings(plan): { id: string; room: RoomId; poly: Vec2[] }[]`: quarter-circle sectors as 16-segment polygons with radius = door width
  - `flatOutline(plan): Vec2[]`: outer face of the exterior walls
  - `roomArea(room): number` in mm²
- `unit8.ts` exports `const UNIT8: Plan`.

**Label sizes** in mm. The test compares sorted pairs, so the orientation against the image is the builder's call.

| Room | Brochure label | mm |
|---|---|---|
| living | 33'0"×10'6" | 10058×3200 |
| master | 14'0"×11'4" | 4267×3454 |
| bed1 | 11'1"×10'4" | 3378×3150 |
| bed2 | 10'11"×10'4" | 3327×3150 |
| kitchen | 14'4"×7'7" | 4369×2311 |
| toiletM | 5'11"×7'11" | 1803×2413 |
| toilet1 / toilet2 | 5'11"×6'3" | 1803×1905 |
| store | 4'2"×3'9" | 1270×1143 |
| utility | 9'10"×3'5" | 2997×1041 |
| balcony | 4'5"×10'6" | 1346×3200 |

- [ ] **Step 1: Write the failing tests:**
  - **`room sizes match brochure`:** for every room with a `label`, the sorted bounding-box sides of `poly` are within ±10 mm of the sorted `{a, b}`.
  - **`openings fit in their walls`:** for every opening, `offset ± width/2` lies within `[0, wallLength]`, and its wall exists.
  - **`wall face ids are unique and stable`:** ids are unique. A snapshot of the sorted id list catches accidental renames, which would orphan saved wall colours.
  - **`every door swing lies inside its room`:** each sector polygon's vertices lie inside, or within 1 mm of, the room polygon named by `into`.
  - **`rooms do not overlap walls`:** no room polygon intersects a wall footprint by more than 1 mm².
  - **`obstacles lie inside their rooms`**
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3: Write `UNIT8`.**
  - Lay the rooms out from the label sizes with `INT_WALL` / `EXT_WALL` between them.
  - Calibrate unlabelled positions against `reference/unit8.png` at about 16.4 px/ft. That covers the foyer, the passage, door and window positions, the column at Bedroom-II top-right, the column at the Master bedroom's left, and the kitchen L-counter and utility sink.
  - Sanitary fittings are standard: WC 400×700, basin 500×400 at 850 high, shower zone 900×900 at 0 high.
  - Add `context`: the corridor strip on the left (2000 wide) and the lift-lobby boundary as grey massing.
- [ ] **Step 4: Implement `derive.ts`.**
- [ ] **Step 5:** Run `npm test`. Expected: PASS.
- [ ] **Step 6: Commit** with `feat(planner): flat 8 plan data and derived geometry`.

### Task 3: Fit engine

**Files:**
- Create: `src/fit/geometry.ts`, `src/fit/fit.ts`, `test/fit.test.ts`

**Interfaces:**
- Consumes: `Plan`, `wallFootprints`, `doorSwings`, `flatOutline` (Task 2), and `Piece` (Task 4's type; define it in Task 3 in `src/layout/types.ts` and leave the rest of that file to Task 4)
- Produces:
  - `pieceFootprints(p: Piece): Vec2[][]`: convex polygons; an L-shape gives two, everything else one; a cylinder is a 24-gon
  - `interface FitWorld { plan: Plan; walls: {id: string; poly: Vec2[]}[]; swings: { id: string; room: RoomId; poly: Vec2[] }[]; obstacles: Obstacle[]; outline: Vec2[] }`
  - `buildFitWorld(plan): FitWorld`
  - `type FitState = 'ok' | 'tight' | 'hit'`
  - `interface Clearance { dir: 'front' | 'back' | 'left' | 'right'; mm: number; from: Vec2; to: Vec2 }`
  - `checkPiece(p: Piece, others: Piece[], world: FitWorld): { state: FitState; reason: string | null; clearances: Clearance[] }`

**`Piece`** (in `src/layout/types.ts`):
```ts
type Shape = 'box' | 'rounded' | 'cylinder' | 'lshape' | 'bed'
interface Piece { id: string; name: string; shape: Shape; w: number; d: number; h: number; arm?: { w: number; d: number }; color: string; x: number; z: number; rot: number /* degrees */; elevation: number; locked: boolean }
```

**How fit works:**
- **Overlap** uses the separating-axis test (SAT) on convex polygons in 2D, plus height: two things collide only if their `[elevation, elevation + h]` ranges also overlap.
  - Walls are full height.
  - Door swings run from 0 to `DOOR_H`.
  - Obstacles run from 0 to their `height`.
- **Outside the flat:** a piece is `hit` with reason "outside the flat" if any footprint vertex lies outside `flatOutline`.
- **Clearances:** for each of the piece's four local directions, cast a ray from the midpoint of that side along its outward normal. Report the distance to the nearest edge of any wall, obstacle or other piece (rays ignore door swings).
- **States:** the result is `tight` if any clearance is under `TIGHT` and there is no hit.
- **Reasons** name what was hit:
  - "hits wall"
  - "hits Master bedroom door swing"
  - "hits kitchen counter"
  - "hits <other piece name>"
  - "outside the flat"

- [ ] **Step 1: Write the failing tests** against `UNIT8`:
  - a 2000×900 box centred in the living room → `ok`, with all four clearances > 75
  - the same box pushed 40 mm from a living-room wall → `tight`, and the clearance on that side ≈ 40 ±1
  - the same box overlapping a wall by 10 mm → `hit`, "hits wall"
  - a box rotated 30° whose rotated corner crosses a wall while its unrotated box would not → `hit`
  - a box placed in the master bedroom door's swing → `hit`, reason contains "door swing"
  - a coffee table (h 450, elevation 0) under a TV unit (elevation 1200) → `ok`; with the TV unit's elevation at 300 → `hit`
  - a box centred in the corridor `context` → `hit`, "outside the flat"
  - an L-shape whose arm overlaps another piece → `hit`, "hits <name>"
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement `geometry.ts`** (SAT, point-in-polygon, ray-to-segment distance) and **`fit.ts`**.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with `feat(planner): fit engine with tight and hit states`.

### Task 4: Layout state, undo and persistence

**Files:**
- Modify: `src/layout/types.ts`
- Create: `src/layout/defaults.ts`, `src/layout/store.ts`, `src/layout/serialize.ts`, `test/layout.test.ts`

**Interfaces:**
- Consumes: `Piece`, `RoomId`, `FloorFinish`, `Units`, `UNIT8`
- Produces:
  ```ts
  interface Layout { version: 1; name: string; pieces: Piece[]; wallColors: Record<string, string> /* WallFace.id → #rrggbb */; ceilingColor: string; floors: Partial<Record<RoomId, { finish: FloorFinish; tint: string }>>; sunAngle: number /* 0–360 */; units: Units }
  defaultLayout(name = 'Plan A'): Layout       // walls #f4f1ea, ceiling #ffffff, floors from Room.floor, sunAngle 135, units 'imperial', no pieces
  validateLayout(x: unknown): Layout | null     // shape-checks every field; clamps numbers; drops unknown face ids; migrates version-less input to version 1
  interface Store { get(): Layout; set(next: Layout, opts?: { history?: boolean }): void; undo(): boolean; redo(): boolean; subscribe(fn: (l: Layout) => void): () => void }
  createStore(initial: Layout): Store           // history depth 100; set with history:false (mid-drag) coalesces into the last entry
  interface Library { active: string; layouts: Record<string, Layout> }
  loadLibrary(storage: Storage): { lib: Library; warning: string | null }   // key 'planner.v1'; any invalid layout is dropped with a warning; an empty result gives defaultLayout
  saveLibrary(storage: Storage, lib: Library): void
  exportLayout(l: Layout): Blob ; importLayout(text: string): Layout | null
  ```

- [ ] **Step 1: Write the failing tests:**
  - **`undo restores a deleted piece`, and `redo` re-deletes it.**
  - **Coalescing:** 50 `set(..., {history: false})` calls followed by one `set` leave a single undo step.
  - **`loadLibrary` handles bad storage:**
    - storage holding `'{not json'` → default library plus a warning
    - storage holding `{ "layouts": { "A": { "pieces": "x" } } }` → default library plus a warning
    - storage holding a version-less valid layout → migrated, with no warning
  - **`importLayout` rejects bad files:** a piece with `w: -5`, or a non-object → `null`.
  - **Round trip:** `importLayout(await exportLayout(l).text())` deep-equals `l`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Autosave is not in the store: Task 8 wires `subscribe` to a 400 ms debounced `saveLibrary`.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** with `feat(planner): layout store, undo/redo, validation`.

### Task 5: Renderer, shell and views

**Files:**
- Create: `index.html`, `src/main.ts`, `src/styles.css`, `src/render/renderer.ts`, `src/render/shell.ts`, `src/render/floors.ts`, `src/render/lights.ts`, `src/views/views.ts`, `test/tier.test.ts`

**Interfaces:**
- Consumes: `UNIT8`, `wallFaces`, `Layout`
- Produces:
  ```ts
  type Tier = 'low' | 'high'
  pickTier(i: { webgpu: boolean; dpr: number; cores: number; mobile: boolean }): Tier   // high iff webgpu && cores >= 6 && !mobile
  interface Viewer { renderer: WebGPURenderer; scene: Scene; tier: Tier; isWebGPU: boolean; requestRender(): void; setView(v: 'top' | 'orbit' | 'walk'): Promise<void>; camera(): Camera; dom: HTMLCanvasElement }
  createViewer(canvas: HTMLCanvasElement): Promise<Viewer | null>   // null → caller shows "Your browser can't show 3D (needs WebGPU or WebGL2)"
  interface Shell { walls: Mesh; faceOfTriangle(tri: number): string | null; setWallColor(faceId: string, hex: string): void; setCeiling(hex: string, visible: boolean): void; setFloor(room: RoomId, finish: FloorFinish, tint: string): void; roomAt(p: Vec2): RoomId | null }
  buildShell(plan: Plan, layout: Layout): Shell
  setSun(angleDeg: number): void   // in lights.ts
  ```

**Renderer:**
- `forceWebGL` is true when the URL has `?webgl`. Call `await renderer.init()`. Set `isWebGPU` from `renderer.backend.isWebGPUBackend`.
- **Render on demand:** `setAnimationLoop` runs a callback that renders only while `dirty`, or while the controls are still damping.

**Walls:**
- Each wall face is a `ShapeGeometry` (the face rectangle with an opening hole for each opening), placed on its side. Add reveals inside the openings and top caps.
- Merge every face into one `BufferGeometry` with a vertex `color` attribute, then record each face's vertex range and a triangle→face lookup. `setWallColor` rewrites that range and sets `needsUpdate`.
- Material: `MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.9 })`.
- Window glass is a single merged transparent mesh.

**Floors:**
- One mesh per room.
- `floors.ts` exports `floorMaterial(finish, tint)` with TSL patterns at real scale:
  - tile: 600 mm grid with 3 mm grout
  - wood: 150 mm planks with random lengths
  - marble: veins from noise
  - cement: low-frequency noise

**Other shell parts:** ceiling (hidden in Top and Orbit views), obstacles (light grey), slabs, and context massing (`#888` at 40% opacity).

**Lights:** a hemisphere light plus a directional sun with soft PCF shadows. Shadow map size is 2048 on the high tier and 1024 on low. Only the walls, obstacles and furniture cast shadows.

**Views:**
- **Top:** `OrthographicCamera` straight down, controlled by `MapControls` with rotation disabled.
- **Orbit:** `PerspectiveCamera` (fov 50) with damped `OrbitControls`, the polar angle limited to below 85°, and the target at the flat's centre.
- **Walk:** loaded with `import('./walk')` in Task 8.

**`index.html`:** contains the canvas, the panel root, the noindex meta, the theme snippet and the fonts.

- [ ] **Step 1: Write the failing tests** for `pickTier`: four cases covering each condition.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL. **Step 3:** Implement `pickTier`. **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Implement the remaining files.**
- [ ] **Step 6: Check in the browser.** Run `npm run dev` and open `/planner/`. The flat renders and switching between Top and Orbit works. The console shows no errors in both `/planner/` and `/planner/?webgl`. After 2 s of idle, rendering stops (log the frame count).
- [ ] **Step 7: Commit** with `feat(planner): WebGPU viewer, procedural shell and views`.

### Task 6: Furniture, dragging and fit overlays

**Files:**
- Create: `src/render/furniture.ts`, `src/render/overlays.ts`, `src/interact/pointer.ts`, `test/snap.test.ts`

**Interfaces:**
- Consumes: `Viewer`, `Shell`, `Store`, `checkPiece`, `buildFitWorld`, `pieceFootprints`, `formatLength`
- Produces:
  - `syncFurniture(viewer, layout): void`: keeps one mesh per piece, sharing geometry per shape and size
  - `pickPiece(ev): string | null`
  - `snapToWall(p: Piece, world: FitWorld, within = 150): Piece`: moves the piece flush against the nearest wall face and turns it to match that wall's angle, if that face is within `within` mm
  - `showFit(pieceId: string | null): void`: draws the outline colour, clearance lines and their HTML labels

**Interaction (`pointer.ts`):**
- Pointer events handle selection and dragging on the `y = elevation` plane. While dragging, `store.set(..., {history: false})`; on release, `set` with history.
- Keys:
  - **R:** rotate 90°. **Shift+R:** rotate 15°.
  - **Arrow keys:** move 10 mm; **Shift+arrow:** 100 mm.
  - **Delete:** remove the piece. **Ctrl+D:** duplicate it.
  - **Ctrl+Z / Ctrl+Shift+Z:** undo / redo.
- Locked pieces don't drag.
- Orbit and Map controls are disabled while dragging.

**Outline colours:**
- `ok`: `--accent` `#6366f1`
- `tight`: `#fbbf24`, with the note "Tight: brochure sizes may be off by ~3″"
- `hit`: `#f87171`, showing the `reason`

**Floor markers:** door swing arcs are drawn on the floor as thin lines at all times.

- [ ] **Step 1: Write the failing tests:**
  - **`snapToWall`, normal case:** a box 100 mm from a living-room wall at 10° ends flush (clearance 0 ±1) and parallel to the wall.
  - **`snapToWall`, too far:** a box 400 mm away is unchanged.
- [ ] **Step 2:** FAIL. **Step 3:** Implement `snapToWall`. **Step 4:** PASS.
- [ ] **Step 5: Implement the rendering and pointer files.**
- [ ] **Step 6: Check in the browser.** Add a piece through a temporary console helper. Dragging it into a wall turns it red, dragging it close turns it amber, the clearance labels update live, undo works, and dragging holds about 60 fps (DevTools performance panel).
- [ ] **Step 7: Commit** with `feat(planner): furniture dragging with live fit feedback`.

### Task 7: Panel UI, painting, floors, rooms and measuring tape

**Files:**
- Create: `src/ui/panel.ts`, `src/ui/addPiece.ts`, `src/ui/selected.ts`, `src/ui/paint.ts`, `src/ui/rooms.ts`, `src/interact/measure.ts`

**Interfaces:**
- Consumes: everything above
- Produces: `mountPanel(root: HTMLElement, ctx: { viewer, shell, store, world }): void`

**Panel layout:** a right-hand sidebar, 320 px wide. Below 768 px it becomes a bottom sheet you can drag to collapse. Sections:
- **View:** Top / Orbit / Walk; a ceiling toggle (Walk only); the sun-angle slider.
- **Units:** ft-in / cm.
- **Add piece:**
  - fields: name, shape, W, D, H, plus arm W/D for an L-shape, elevation (default 0) and colour
  - each length field uses `parseLength` and shows `formatBoth` beneath; invalid input is outlined red and "Add" is disabled
  - the new piece is placed at the centre of the current view's room, then auto-checked
- **Selected:** edit every field; rotate, duplicate, delete, lock.
- **Paint:**
  - clicking a wall face selects it (`shell.faceOfTriangle`) and highlights it
  - `<input type="color">` repaints it
  - "Apply to whole room" paints every face whose `room` matches
  - "Reset" restores the defaults
  - a row of the 8 most recently used colours
  - a ceiling colour field
- **Floors:** for each room, a finish `<select>` and a tint.
- **Rooms:** each room's name, its area in sq ft and m², its free area (room area minus the footprints of pieces and obstacles in it), and its pieces. Clicking a piece selects it.

**Measuring tape (`measure.ts`):**
- Press **M** or the tape button, then click two points on the floor.
- Draws a line with its length label. **Esc** clears it.
- Snaps to wall corners within 50 mm.

- [ ] **Step 1: Check in the browser.**
  - Add "Sofa" at `7' x 3' x 2'9"`. It appears in the living room and in the Rooms list.
  - Paint one living-room wall `#2f4f4f`, then apply that colour to the whole room.
  - Set the master bedroom floor to wood.
  - Measure the living room's long wall: it reads 33' 0" ±1".
  - At 375 px wide the panel works as a bottom sheet.
- [ ] **Step 2: Commit** with `feat(planner): panel, painting, floors, rooms, tape`.

### Task 8: Saved layouts, export, screenshot, Walk mode and AO

**Files:**
- Create: `src/ui/layouts.ts`, `src/views/walk.ts`, `src/render/ao.ts`, `src/io.ts` (lazy-loaded)
- Modify: `src/main.ts`

**Interfaces:**
- Consumes: `loadLibrary`, `saveLibrary`, `exportLayout`, `importLayout`, `Viewer`, `buildFitWorld`

**Layouts panel:**
- Wire autosave: `store.subscribe` → 400 ms debounced `saveLibrary`.
- On load, show any `warning` from `loadLibrary` as a dismissible banner.
- Layouts can be created, renamed, duplicated, deleted (with a confirmation) and switched.
- **Export:** downloads `<name>.planner.json`.
- **Import:** a file input; on `null`, show "That file isn't a planner layout".
- **Screenshot:** render once at 2× and save `<name>.png` via `canvas.toBlob`.

**Walk mode (`walk.ts`):**
- Desktop uses `PointerLockControls` with WASD, at `EYE_H`.
- Touch uses a left-thumb joystick to move and a right-side drag to look.
- Collision: a 250 mm circle against the wall footprints and obstacles (reuse `geometry.ts`).
- Walk starts in the living room, facing the balcony.

**AO (`ao.ts`):** high tier only. A TSL GTAO node through `PostProcessing`, loaded with `import()` the first time Orbit or Walk is shown.

- [ ] **Step 1: Check in the browser.**
  - Corrupt `localStorage['planner.v1']` by hand and reload: the banner shows and the default layout loads.
  - Export a layout, import it into a new layout, and confirm it matches.
  - The screenshot downloads.
  - Walk mode can't pass through walls.
  - The Network panel shows `walk` and `ao` chunks fetched only on first use.
- [ ] **Step 2: Commit** with `feat(planner): saved layouts, export/import, screenshot, walk, AO`.

### Task 9: Budget check, production build and site integration

**Files:**
- Create: `_src/planner/scripts/check-budget.mjs`, `_src/planner/README.md`
- Build output: `<repo>/planner/**`

**Budget check (`check-budget.mjs`):**
- Gzip-size every JS file that `planner/index.html` references directly or through modulepreload. Lazy chunks are reported separately.
- Exit 1 if the initial total exceeds 450 KB. Warn if it exceeds 350 KB.
- Print a table.

**`README.md`:**
- how to run (`npm i`, `npm run dev`, `npm test`, `npm run build`)
- where the output goes
- the measured bundle sizes
- the privacy rules from the Global Constraints

- [ ] **Step 1:** Run `npm run build`. Expected: the budget table prints and the exit code is 0.
- [ ] **Step 2: Serve the repo root locally** with `npx serve E:\portfolio\ratnajagadeesharava.github.io` and open `http://localhost:3000/planner/`.
  - The first interactive frame arrives in under 1.5 s (Performance panel).
  - Draw calls are under 150 (log `renderer.info.render.drawCalls`).
  - There are no console errors with `?webgl` or without it.
  - `/`, `/blog.html` and `/404` look unchanged.
- [ ] **Step 3: Check nothing private is committed.** `git status`, then `git grep -n -i -f _src/planner/reference/forbidden.txt` returns no hits, and nothing under `_src/planner/reference/` is tracked.
- [ ] **Step 4: Commit** with `feat(planner): production build at /planner/`. Pushing to `main` (the deploy) is the owner's call. Ask first.
