# Flat Planner: play, routes and looks (implementation plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the features in `DESIGN-play.md` to the existing planner:
- a drivable, body-sized car
- doors you can open
- wardrobe and cabinet fronts
- daily routes
- Day and Evening looks
- a complete floor that runs only on the owner's machine

**Architecture:**
- **Pure modules, unit-tested:**
  - `src/play/sweep.ts`: car motion, built on the fit engine's own solids
  - `src/fit/fronts.ts`: front zones
  - `src/play/grid.ts`, `edt.ts`, `route.ts`: routes (grid, distance transform, A*)
- **Rendering:** `src/render/mood.ts` for the looks, `src/render/doors.ts` for door leaves.
- **UI and play:** under `src/play/`. This code is lazy-loaded the first time Drive or Routes is used.
- **Render loop:** the viewer gains `hold()`. It draws every frame only while something animates.
- **Complete floor:** loaded from the git-ignored `reference/` folder, only in `--mode full`.

**Tech Stack:** three 0.187 (`three/webgpu`, `three/tsl`, `three/addons`), Vite 8, Vitest 5, TypeScript 5 strict, Node 26. Same as `PLAN.md`; no new dependencies.

**Spec:** `_src/planner/DESIGN-play.md`, which builds on `_src/planner/DESIGN.md`. Read both. The "Builder-check calls" in DESIGN-play are binding.

## Global Constraints

Every rule in `PLAN.md` "Global Constraints" still holds: paths, branch `planner`, never commit `reference/`, the forbidden terms, page metadata, untouched portfolio pages, mm units, the import rules and the draw-call cap. On top of those:

- **No new dependencies.** No physics engine.
- **Budgets (gzip, level 9):**
  - initial JS ≤ 350 KB; the hard cap of 450 KB stays in `check-budget.mjs`
  - the `play` chunk ≤ 40 KB
- **Render loop:** idle means zero frames. Continuous frames run only while a `viewer.hold()` is outstanding.
- **Constants**, exported from `src/play/constants.ts`:

  | Constant | Value |
  |---|---|
  | `BODY_PRESETS` | `person {w:600,d:450,h:1700}`, `tray {w:750,d:450,h:1700}`, `wheelchair {w:700,d:1100,h:1300}`, `vacuum {w:350,d:350,h:100}` |
  | `CAR_SPEED` | 1500 (mm/s) |
  | `CAR_TURN` | 270 (°/s) |
  | `SUBSTEP` | 20 (mm) |
  | `ARRIVE` | 30 (mm) |
  | `TRAIL_SECONDS` | 30 |
  | `GRID_CELL` | 25 (mm) |
  | `GRID_DEBOUNCE` | 150 (ms) |
  | `DOOR_ANIM_MS` | 400 |
  | `LEAF_THICK` | 40 |
  | `SKIRTING_H` | 100 |
  | `CEILING_LIGHT_K` | 2700 |
  | `MAX_POINT_LIGHTS` | 12 |
  | `LIFT_DOOR_W` | 900 |
  | `LIFT_DOOR_H` | 2100 |
  | `LIFT_CAR` | `{w:1300,d:2000}` |
  | `DRAWER_GAP` | 50 (default drawer depth = `d − 50`) |

- **Car vs fit (anti-goal #1):**
  - The car and routes collide with exactly the solids `checkPiece` uses, through the shared `collectSolids` (Task 2).
  - The grid may only be **more** conservative than the live sweep.
- **Privacy of the complete floor:**
  - Its geometry lives only in `_src/planner/reference/floor-context.ts` (git-ignored).
  - The public build (`npm run build`) must not contain the marker `FLOOR_CONTEXT_V1`; `scripts/check-budget.mjs` fails the build if it does.
  - Unit tests use a synthetic fixture under `test/fixtures/`, never `reference/`.
- **Session state vs layout:**
  - Car pose, door open state and fronts' "Open" state are session state and never go into `Layout`.
  - Routes, `front`, `glow` and `material` go into `Layout` v2.
- **Mood:** stored in `localStorage` key `planner.mood` (`'day' | 'evening'`, default `'day'`), separate from layouts. The panel theme follows the mood, not the site theme.

## Review Focus

1. **A fast car into a thin wall.** At `CAR_SPEED` with a 100 ms frame (a slow device), the car must not tunnel through a 115 mm wall or a 40 mm door leaf. Test in Task 2.
2. **Stale route results.** A piece moved while a route is shown must re-check the route. A result computed for an older layout revision must be discarded, never displayed. Test in Task 7.
3. **The carried piece goes away mid-drive.** If it is deleted, or the layout is switched, imported or undone while it is carried (or while driving), the body falls back to "person". There is no crash and no ghost piece. Test in Task 6.
4. **Holds must always be released.** A view switch, Walk entry or a layout switch during a door animation, a car drive or a route play must release every `hold()`. Afterwards the frame counter must not advance while idle. Test in Task 5 (doors) and Task 6 (drive).
5. **Old saves load without loss.** v1 layouts in `localStorage` and exported v1 files load as v2 with nothing lost, and re-export as v2. Test in Task 1.

---

### Task 1: Layout v2 schema

**Files:**
- Modify:
  - `src/layout/types.ts`
  - `src/layout/serialize.ts`
  - `src/layout/defaults.ts`
- Test:
  - `test/layout.test.ts` (extend)
  - create `test/fixtures/layout-v1.json` (copy one real v1 export shape from the existing tests)

**Interfaces:**
- **Produces:**
  - `Piece.front?: Front`
  - `Front = { kind: 'hinged' | 'sliding' | 'drawers'; leaves?: 1|2|3|4; depth?: number }`
  - `Piece.glow?: boolean`
  - `Piece.material?: 'fabric' | 'wood' | 'metal' | 'plain'`
  - `Layout.version: 2`
  - `Layout.routes: Route[]`
  - `Route = { id: string; name: string; from: Vec2; to: Vec2 }`
  - `FRONT_SHAPES: ReadonlySet<Shape> = new Set(['box','rounded','bed'])`, in `types.ts`
- **Consumes:** the existing `validateLayout`, `importLayout` and `loadLibrary` repair pipeline.

- [ ] **Step 1: Write failing tests** in `test/layout.test.ts`:
  - `migrates v1 to v2`: `importLayout(<fixture text>)` has `version === 2` and `routes` equal to `[]`, and every v1 piece field is deep-equal to the fixture.
  - `repairs front`:
    - `{kind:'hinged', leaves:7}` becomes `leaves: 4`
    - `{kind:'drawers', depth:-5}` loses `depth`
    - `{kind:'nope'}` drops `front`
    - `front` on a `cylinder` is dropped
    - `front` on a `bed` with kind `hinged` becomes `{kind:'drawers'}`
  - `repairs routes`: drop non-finite points and duplicate ids, and default `name` to `'Route'`.
  - `exports v2`: `JSON.parse(await exportLayout(l).text()).version === 2`.
  - `keeps glow and material`; drops `material: 'gold'`.
- [ ] **Step 2: Run** `npx vitest run test/layout.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Version: `version: 1 | undefined` migrates to 2; any other version gets per-field repair with a note, as v1 does today.
  - `defaultLayout()` gets `routes: []`.
  - Leaf counts clamp to the range 1..4.
  - `depth` is clamped to 50..`MAX_LENGTH_MM`.
- [ ] **Step 4: Run** `npm test` and `npx tsc --noEmit`. Expected: all pass. Existing v1 tests are updated only where they assert `version: 1`.
- [ ] **Step 5: Commit** `feat(planner): layout v2 — routes, fronts, glow, material`

### Task 2: Shared solids and the car sweep

**Files:**
- Modify: `src/fit/fit.ts` (extract `collectSolids`; `checkPiece` behaviour unchanged)
- Create:
  - `src/play/constants.ts`
  - `src/play/sweep.ts`
- Test:
  - `test/sweep.test.ts`
  - `test/fit.test.ts` (must stay green untouched)

**Interfaces:**
- **Produces**, in `fit.ts`:

  ```ts
  export interface Solid { name: string; kind: 'wall'|'obstacle'|'piece'|'swing'|'front'|'leaf'; polys: Vec2[][]; lo: number; hi: number }
  export function collectSolids(world: FitWorld, pieces: Piece[], opts?: { exclude?: string; swings?: boolean }): Solid[]
  ```

  - Walls have the band `[-1e9, 1e9]`.
  - Floor coverings are excluded.
  - Swings, which `checkPiece` checks separately, are included only with `swings: true`; their band is `[0, DOOR_H]`.

- **Produces**, in `sweep.ts`:

  ```ts
  export interface Body { key: 'person'|'tray'|'wheelchair'|'vacuum'|'custom'|'carry'; w: number; d: number; h: number; label: string }
  export interface Pose { x: number; z: number; yaw: number }   // yaw in degrees, same convention as Piece.rot
  export interface DriveWorld { solids: Solid[]; outline: Vec2[] | null }   // outline null = no outline test (full floor)
  export function driveWorld(world: FitWorld, pieces: Piece[], extra: Solid[], opts?: { exclude?: string; outline?: Vec2[] | null }): DriveWorld
  export function bodyPoly(b: Body, p: Pose): Vec2[]
  export function collides(b: Body, p: Pose, w: DriveWorld): Solid | null   // band [0, b.h]
  export function moveBody(b: Body, from: Pose, to: Pose, w: DriveWorld): { pose: Pose; hit: Solid | null }
  export function sideGaps(b: Body, p: Pose, w: DriveWorld): { width: number; left: string; right: string }
  ```

- **Notes:**
  - Door swings are **not** car solids, but closed door leaves are (passed in `extra`, from Task 5).
  - `moveBody` splits the move into steps of `SUBSTEP` or less, rotating and translating together. On a collision it retries the step with only the component along the wall (the x part, then the z part). The pose is never left overlapping a solid.
  - `sideGaps.width` is the passage width at the pose: the body's width plus the free distance to the left and to the right, measured with `rayPolygon` from the body's side midpoints, for solids in the band. `left` and `right` name the nearest solids.

- [ ] **Step 1: Write failing tests.**
  - `test/fit.test.ts` unchanged plus `collectSolids` cases:
    - it excludes coverings
    - `exclude` removes that piece
    - walls are infinite in height
  - `test/sweep.test.ts`:
    - **no tunnelling:** a person at (0,0) asked to move 150 mm (one 100 ms frame) toward a 115-mm wall 50 mm ahead ends with `collides === null`, `hit.kind === 'wall'`, and the pose short of the wall
    - **slides:** a move at 45° into a wall along x keeps a positive x progress
    - **height bands:**
      - a vacuum (h 100) passes under a piece with `elevation: 150, h: 600`
      - a person is blocked by the same piece
      - both pass over a rug (h 8)
    - **outline:** a body leaving `outline` is blocked (`hit.name === 'outside the flat'`)
    - **sideGaps:** a person centred in a 900 mm corridor along z gives `width` 900 ± 1, naming both walls
    - **parity with fit:** for 50 random piece placements inside UNIT8, `collides(body = piece size as 'carry', pose = piece pose, driveWorld(exclude: piece))` is non-null iff `checkPiece` is `hit`, with door swings excluded from both
- [ ] **Step 2: Run** `npx vitest run test/sweep.test.ts test/fit.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement**, reusing `convexOverlap`, `rayPolygon`, `pointInPolygon` and `pieceFootprints`.
- [ ] **Step 4: Run** `npm test` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(planner): shared solids and car sweep`

### Task 3: Front zones and door-leaf stops

**Files:**
- Create: `src/fit/fronts.ts`
- Modify:
  - `src/fit/fit.ts` (fronts take part in `checkPiece` and `collectSolids`)
  - `src/plan/derive.ts` (export `doorHinge`)
- Test: `test/fronts.test.ts`

**Interfaces:**
- **Produces:**

  ```ts
  export function frontZones(p: Piece): Vec2[][]
  export function doorHinge(plan: Plan, openingId: string): { hinge: Vec2; closed: Vec2; open: Vec2; width: number; into: RoomId } | null
  export function leafPoly(h: NonNullable<ReturnType<typeof doorHinge>>, angleDeg: number): Vec2[]
  export function leafStop(plan: Plan, openingId: string, pieces: Piece[]): number
  ```

  - **`frontZones`:** convex polygons in plan mm on the piece's local +z face.
    - `hinged`: one quarter-disc per leaf, radius `w/leaves`, using the hinge rules in DESIGN-play call 5. Each disc is the hinge plus a 16-segment arc, circumscribed so it never under-sizes.
    - `drawers`: the rectangle `w × (depth ?? d − DRAWER_GAP)`.
    - `sliding` or none: `[]`.
  - **`doorHinge`:** unit vectors `closed` and `open`; refactor `doorSwings` to use it.
  - **`leafPoly`:** the leaf rectangle `width × LEAF_THICK`, rotated from `closed` toward `open` by `angleDeg`.
  - **`leafStop`:** the largest whole degree from 0 to 90 at which `leafPoly` overlaps no piece footprint with a band below `DOOR_H` (coverings excluded). It returns 90 when nothing is in the way.
- **`checkPiece` additions** (reason strings exact):
  - A piece's own zones hitting a wall, obstacle, door swing or piece: `hit`, reason `"<name> doors hit <other>"`, or `"<name> drawers hit <other>"` for drawers.
  - Another piece `q`'s zones overlapping `p`: `p` is `hit`, reason `"hits <q.name> doors"` (or `drawers`).
  - Zone band: `[elevation, elevation + h]`.
  - `collectSolids` adds every piece's zones as `kind: 'front'` **only when passed `openFronts: Set<string>`** containing that piece id. So closed fronts don't block the car (call 5).
- [ ] **Step 1: Write failing tests** in `test/fronts.test.ts`:
  - `frontZones` areas: hinged, 1 leaf, w 900 has area ≥ π·900²/4; 2 leaves on 1200 gives two discs of radius 600; drawers default depth `d − 50`.
  - Rotated 90°, the zones are rotated (the centroid moves to −x for a front facing +z rotated 90°).
  - A wardrobe facing a bed 400 mm away with hinged leaves of 500 gives the wardrobe `hit` with reason `"Wardrobe doors hit Bed"` and the bed `hit` with `"hits Wardrobe doors"`.
  - Sliding gives no zone.
  - `leafStop` on a real UNIT8 bedroom door with a 600×600 box placed 500 mm from the hinge in the swing is between 0 and 90 exclusive, and with nothing there it is 90.
  - `doorSwings` output is unchanged (snapshot of the existing array).
- [ ] **Step 2: Run** `npx vitest run test/fronts.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(planner): front zones and door-leaf stops`

### Task 4: Grid, distance transform and routes (pure, plus a worker)

**Files:**
- Create:
  - `src/play/grid.ts`
  - `src/play/edt.ts`
  - `src/play/route.ts`
  - `src/play/route.worker.ts`
- Test: `test/route.test.ts`

**Interfaces:**
- **Produces:**

  ```ts
  export interface Grid { x0: number; z0: number; cell: number; nx: number; nz: number; owner: Int32Array }   // -1 free, else index into names
  export function rasterize(w: DriveWorld, band: [number, number], bounds: { minX: number; minZ: number; maxX: number; maxZ: number }, cell?: number): { grid: Grid; names: string[] }
  export function edt(g: Grid): { dist: Float32Array; nearest: Int32Array }   // exact Euclidean (Felzenszwalb) over cell centres, in mm, with the nearest solid's index
  export type RouteResult =
    | { ok: true; path: Vec2[]; lengthMm: number; narrowestMm: number; at: Vec2; between: [string, string]; tightTurns: Vec2[] }
    | { ok: false; blockAt: Vec2; reason: string }
  export function findRoute(g: Grid, names: string[], d: ReturnType<typeof edt>, from: Vec2, to: Vec2, body: Body): RouteResult
  // worker protocol
  export type RouteRequest = { rev: number; world: DriveWorld; band: [number, number]; bounds: {...}; from: Vec2; to: Vec2; body: Body }
  export type RouteReply = { rev: number; result: RouteResult }
  ```

- **Rules:**
  - **Rasterise:** a cell is solid if the cell square overlaps any solid polygon in the band (`convexOverlap`), or if `outline` is set and the cell centre is outside it.
  - **Clearance** = `dist − cell·√2/2`. This is conservative: it measures to the nearest solid cell's boundary.
  - **Passable:** clearance ≥ `w/2`. The start and end cells also need ≥ half the body's diagonal.
  - **Search:** A* over 8 neighbours with octile cost, then line-of-sight smoothing. A shortcut is accepted only if every cell on the segment is passable.
  - **Tight turns:** smoothed vertices with clearance under half the diagonal are reported in `tightTurns`.
  - **Narrowest:** 2 × the minimum clearance along the smoothed path, sampled every cell. `between` is the nearest solid's name on each side of the narrowest point.
  - **No path:** `blockAt` is the reachable cell nearest to `to`; `reason` is `"Doesn't fit"`.
  - **Worker:** handles a `RouteRequest` and posts a `RouteReply`.
- [ ] **Step 1: Write failing tests** in `test/route.test.ts`:
  - `edt` equals brute force on three random 40×40 grids (within 1e-3).
  - **Gaps:** a synthetic world with a 700 mm gap between two boxes:
    - person (600) is `ok`, with `narrowestMm` in [650, 700]
    - wheelchair (700) is not ok
    - a custom 750 body is not ok
  - **Never more permissive than the sweep:** for 30 random synthetic worlds and bodies, every `ok` route with `tightTurns.length === 0` is driven by `moveBody`. The test follows each segment, turning on the spot at vertices, and must arrive within `ARRIVE` with no hit. This is the conservatism guarantee.
  - `lengthMm` along a straight free corridor equals the Euclidean distance ± 1 cell.
  - The UNIT8 living room to the bedroom with an empty layout is `ok` for a person.
- [ ] **Step 2: Run** `npx vitest run test/route.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** For performance, use typed arrays only and no per-cell objects; a binary heap goes in `route.ts`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS, and a 1000×1000 grid route test completes in < 500 ms.
- [ ] **Step 5: Commit** `feat(planner): route grid, EDT and A*`

### Task 5: Looks — Day/Evening, polish and door leaves

**Files:**
- Create:
  - `src/render/mood.ts`
  - `src/render/sky.ts`
  - `src/render/doors.ts`
  - `src/play/doorState.ts`
  - `src/play/frontState.ts`
- Modify:
  - `src/render/lights.ts`
  - `src/render/shell.ts` (skirting, door and window frames, section caps in Orbit)
  - `src/render/furniture.ts` (bevels, `material`, `glow`)
  - `src/render/renderer.ts` (`hold`)
  - `src/ui/panel.ts`, `src/ui/selected.ts` / `pieceForm.ts` (Material select, Lamp toggle, Front row, Open toggle)
  - `src/styles.css` (`[data-mood]`)
  - `src/main.ts`
- Test:
  - `test/mood.test.ts`
  - `test/doors.test.ts`
  - `test/form.test.ts` (extend)

**Interfaces:**
- **Produces:**

  ```ts
  // renderer.ts — Viewer gains:
  hold(): () => void   // while ≥1 hold is outstanding the loop draws every frame; the returned release is idempotent
  holds(): number
  // mood.ts
  export type Mood = 'day' | 'evening'
  export function loadMood(s: Storage): Mood; export function saveMood(s: Storage, m: Mood): void
  export function applyMood(m: Mood, ctx: { scene: Scene; plan: Plan; layout: Layout; requestRender(): void }): void   // also sets document.documentElement.dataset.mood
  // doorState.ts (session)
  export interface DoorState { angle(id: string): number; target(id: string): number; toggle(id: string, pieces: Piece[]): { stoppedAt: number | null }; tick(dtMs: number): boolean; onChange(fn: () => void): () => void; reset(): void; leaves(plan: Plan): Solid[] }
  export function createDoorState(plan: Plan): DoorState
  // frontState.ts (session)
  export interface FrontState { isOpen(id: string): boolean; toggle(id: string): void; progress(id: string): number; tick(dtMs: number): boolean; openIds(): Set<string>; onChange(fn: () => void): () => void; reset(): void }
  export function createFrontState(): FrontState
  // doors.ts
  export function createDoorLeaves(viewer: Viewer, plan: Plan, doors: DoorState): { root: Group; pick(ev: { clientX: number; clientY: number }): string | null; sync(): void }
  ```

- **Door behaviour:**
  - `toggle` targets 90°, or `leafStop` if that is smaller, in which case it returns `stoppedAt`. Toggling again closes.
  - `tick` moves the angles at 90° per `DOOR_ANIM_MS` and returns true while anything is moving. Animating takes a `hold()` and releases it when done.
  - `leaves()` returns every leaf that is not fully open (angle < 90) as `kind: 'leaf'` solids at its current angle, with band `[0, DOOR_H]`.
- **Clicking doors:**
  - In Orbit and Top, a click on a leaf toggles it. The pointer tries `doors.pick` before the piece pick.
  - In Walk, **E** toggles the nearest door within 1200 mm in front of the eye.
  - A stopped door shows the reason line `"<Room> door can only open <n>°"` in the overlay reason area, and flashes the blocking piece red for 1 s.
- **Looks (DESIGN-play "Looks"):**
  - **Day:** the current sun and hemisphere, AgX tone mapping, a sky dome with a gradient, and the sun shadow radius raised (PCF soft; VSM on WebGPU if it works, else PCF).
  - **Evening:**
    - a dusk directional light in the `sunAngle` direction, at low elevation and warm
    - one warm (2700 K) `PointLight` per room centre at ceiling height minus 300
    - emissive ceiling discs
    - a point light for each `glow` piece, at its top
    - all point lights total ≤ `MAX_POINT_LIGHTS`, room lights first, with no shadows
    - a lower exposure and a dusk dome
  - Mood is not part of undo.
  - The header gets a Day / Evening segmented switch; **N** toggles it. The panel CSS uses `[data-mood="day"]` (light glass) and `[data-mood="evening"]` (dark glass).
- **Polish:**
  - 100 mm skirting on every interior wall face; it takes the wall face's colour, darkened 10%.
  - Door frames (50 mm) and window frames with mullions; glass gets roughness 0.05 and metalness 0.
  - Box pieces become rounded with a 6 mm radius, and rounded pieces keep theirs.
  - Materials are procedural TSL roughness/grain at real scale:
    - `fabric`: fine weave, roughness 0.9
    - `wood`: grain along local x, roughness 0.55
    - `metal`: brushed, metalness 0.8
    - `plain`: roughness 0.7
  - Default material by shape:
    - `bed`, `lshape`, `rounded` → fabric
    - `cylinder` → wood
    - `box` → plain
- **Selected form:**
  - a Material select and a Lamp toggle (`glow`)
  - a Front row (None / Hinged / Sliding / Drawers, Leaves 1–4, Depth) and an Open toggle; the row shows only for `FRONT_SHAPES`, and a bed offers only None and Drawers
  - a "front →" arrow overlay on the selected piece when it has a front
  - Open fronts are session state in `src/play/frontState.ts`, with the same `hold`/animate pattern. Open fronts are rendered as door panels swung by 90° (or drawers pulled out).
- **Draw calls:** door leaves are merged into one mesh per door; frames and skirting are merged into the shell meshes. The draw-call budget (< 150) still holds.

- [ ] **Step 1: Write failing tests.**
  - `test/mood.test.ts`:
    - `loadMood` defaults to `'day'`
    - it round-trips through storage
    - a bad value gives `'day'`
    - `applyMood('evening', …)` on a stub scene adds ≤ `MAX_POINT_LIGHTS` point lights, one per room first
    - `applyMood('day')` removes them all
    - with 20 `glow` pieces the total is still ≤ 12
  - `test/doors.test.ts`:
    - `toggle` and then `tick` past 400 ms reach 90
    - with a blocking box, `stoppedAt` equals `leafStop`
    - `leaves()` excludes fully open doors
    - `hold` counting: a viewer stub's holds return to 0 after the animation, and after `reset()` mid-animation (Review Focus 4)
  - `test/form.test.ts`:
    - the Front row is hidden for a cylinder
    - a bed offers only drawers
    - choosing Hinged with 2 leaves commits `front: {kind:'hinged', leaves:2}`
    - Lamp commits `glow: true`
- [ ] **Step 2: Run** `npx vitest run test/mood.test.ts test/doors.test.ts test/form.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`, `npx tsc --noEmit` and `npm run build`. Expected: PASS, with initial JS ≤ 350 KB. If the build is over, move `sky.ts` and the evening lights behind `import()` (call 9).
- [ ] **Step 5: Browser check** (controller, in the Browser pane at the dev server):
  - Day and Evening look like mockups A and B
  - doors open by click and stop at a box
  - `?webgl` works
  - `__planner.frames()` stays flat while idle after a door animation
- [ ] **Step 6: Commit** `feat(planner): day/evening looks, polish, doors and fronts`

### Task 6: Drive mode

**Files:**
- Create:
  - `src/play/drive.ts`
  - `src/play/carMesh.ts`
  - `src/play/trail.ts`
  - `src/play/hud.ts`
- Modify:
  - `src/ui/panel.ts` (Drive section: body select with the presets, Custom W×D×H, "Carry selected piece", Drive button, narrowest readout, Reset)
  - `src/main.ts` (lazy `import('./play/drive')` on the first Drive click or **C**)
- Test: `test/drive.test.ts`

**Interfaces:**
- **Produces:**

  ```ts
  export interface Drive { enable(on: boolean): void; enabled(): boolean; setBody(b: Body): void; body(): Body; pose(): Pose; narrowest(): { width: number; left: string; right: string } | null; resetRun(): void; place(p: Pose): void; dispose(): void }
  export function createDrive(ctx: { viewer: Viewer; store: Store; world: FitWorld; pointer: Pointer; doors: DoorState; fronts: FrontState; hud: HTMLElement; context?: ContextWorld | null }): Drive
  export function mainDoorInside(plan: Plan): Pose   // 600 mm inside the main door, facing into the flat
  export function stepDrive(state: { pose: Pose; target: Pose | null; keys: { f: number; turn: number } }, body: Body, w: DriveWorld, dtMs: number): { pose: Pose; hit: Solid | null }   // pure, tested
  ```

- **Steering:**
  - With **Drive** on, the car heads to the cursor's floor point, turning at `CAR_TURN` and moving at `CAR_SPEED`. It stops within `ARRIVE`.
  - **W/S** drive forward and back; **A/D** turn.
  - Touch follows a dragged finger.
  - While Drive is on, the left mouse button does not move the camera (orbit stays on right-drag), and the pointer's piece dragging is disabled (`pointer.setEnabled(false)`).
  - **Esc** or the button turns it off. Entering Walk turns Drive off.
- **World:** rebuilt from `driveWorld(world, layout.pieces, [...doors.leaves(plan), ...openFrontSolids], { exclude: carry?.id })` whenever the layout, doors or fronts change.
- **Carry:** `body = { key: 'carry', w, d, h }` of the selected piece. If that piece disappears, or the store is reset or undone so it is gone, the body falls back to `person` (Review Focus 3).
- **Feedback:**
  - The HUD shows the body label and size, and "Narrowest so far W · left ↔ right" (the minimum of `sideGaps.width` over the run, recorded only while moving), in the current units.
  - The trail keeps the last `TRAIL_SECONDS` of poses as one `Line2`-free polyline mesh, faded by age.
  - The car is a stylised rounded car (`carMesh.ts`, procedural, ≤ 6 draw calls) scaled to W×D, with a translucent footprint outline at the body's true size.
- **Rendering:** while the car moves or settles, the drive holds `viewer.hold()`. It releases the hold when the pose has not changed for 2 frames, and always on `enable(false)`, a view change or `dispose`.
- **Default placement:** just inside the main door, facing in. With the context shell (Task 8), it is the lift lobby.

- [ ] **Step 1: Write failing tests** in `test/drive.test.ts`:
  - `stepDrive` reaches a target 1 m ahead in about 0.67 s of simulated 16 ms steps, within `ARRIVE`.
  - It turns toward a target behind the car.
  - It stops at a wall with `hit.kind === 'wall'`.
  - With a 100 ms dt it never overlaps (`collides` null after every step) on a dense random set of moves.
  - **Carry fallback:** `createDrive` with a stub viewer and the store, set to carry piece A, then `store.set` without A gives `body().key === 'person'`.
  - **Holds:** after `enable(false)` mid-motion, `viewer.holds() === 0`.
- [ ] **Step 2: Run** `npx vitest run test/drive.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`, `npx tsc --noEmit` and `npm run build`. Expected: PASS, with the `play` chunk ≤ 40 KB and the initial bundle unchanged within ±2 KB.
- [ ] **Step 5: Browser check** (controller):
  - drive with the mouse in Top and Orbit, and with WASD
  - bump a wall and slide
  - a closed door blocks; an opened door passes
  - the vacuum goes under a raised piece
  - the narrowest readout appears
  - frames go flat after stopping
- [ ] **Step 6: Commit** `feat(planner): drive mode with body presets`

### Task 7: Routes

**Files:**
- Create:
  - `src/play/routes.ts` (controller)
  - `src/play/routeView.ts` (path, pins and labels)
- Modify:
  - `src/ui/panel.ts` (Routes section)
  - `src/play/drive.ts` (`play(path)`)
- Test: `test/routes.test.ts`

**Interfaces:**
- **Produces:**

  ```ts
  export interface Routes { startNew(): void; cancel(): void; results(): Map<string, RouteResult | 'pending'>; play(id: string): Promise<'arrived' | { stopped: string }>; dispose(): void }
  export function createRoutes(ctx: { viewer: Viewer; store: Store; world: FitWorld; drive: Drive; doors: DoorState; fronts: FrontState; panel: HTMLElement; context?: ContextWorld | null; workerFactory?: () => Worker }): Routes
  ```

- **Creating a route:** "New route" → click start → click end on the floor (Esc cancels). The route is stored in `layout.routes` with an undoable `store.set`, named `"<start room> → <end room>"`.
- **Checking:**
  - Each route is checked with the current body in the worker.
  - The world for routes treats **every door as open** (no leaf solids) and every front as closed.
  - Each request carries `rev` (a counter bumped on every layout, body or context change). A reply whose `rev` is not the latest is dropped (Review Focus 2).
  - Re-checks are debounced by `GRID_DEBOUNCE`.
- **Panel list, per route:**
  - name
  - ✓ (green), "tight turn" (amber) or ✗ (red)
  - length and narrowest in the current units, with `between`
  - Play, Rename, Delete
- **Labels:** the panel shows both "Route narrowest" (grid) and, after Play, "Driven narrowest" (live), labelled. If the result is ✗, the note "may fit if turned carefully — try driving it" appears (call 2).
- **Scene:** the path is a dashed line on the floor, with a red pin at `blockAt` for ✗ and amber pins at `tightTurns`.
- **Play:**
  - It sets Drive on, places the car at `from` facing the first segment, and follows the path with `stepDrive` targets.
  - At each closed door it reaches, it calls `doors.toggle`. If `stoppedAt` is below the angle the body needs, play stops with `{ stopped: "<Room> door can only open <n>°" }` (call 1).
  - A hit also stops play, with `"Stuck at <name>"`.
  - Play holds `hold()` while running.

- [ ] **Step 1: Write failing tests** in `test/routes.test.ts` (inject `workerFactory` with an in-process fake that calls `findRoute` synchronously but replies on a microtask):
  - A route is added with an undoable name.
  - **Stale replies:** two quick layout changes give only the reply with the latest `rev` in `results()`.
  - Moving a piece into the path flips ✓ to ✗ after the debounce.
  - Delete is undoable.
  - `play` on an `ok` route on UNIT8 with an empty layout returns `'arrived'`.
  - `play` through a door blocked to 30° returns `{ stopped: /can only open 30°/ }`.
- [ ] **Step 2: Run** `npx vitest run test/routes.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`, `npx tsc --noEmit` and `npm run build`. Expected: PASS and within budgets.
- [ ] **Step 5: Browser check** (controller):
  - create Bed → toilet
  - move the bed into the way and see ✗ with a pin
  - Play drives it, opening doors
  - frames go flat after
- [ ] **Step 6: Commit** `feat(planner): daily routes`

### Task 8: Complete floor (local only) and moving day

**Files:**
- Create:
  - `src/context/types.ts` (types only, committed)
  - `src/context/load.ts`
  - `src/context/shell.ts` (meshes)
  - `test/fixtures/context-fixture.ts` (synthetic, tiny)
- Create, **never committed:** `reference/floor-context.ts`
- Modify:
  - `package.json` (scripts)
  - `vite.config.ts` (mode `full` → outDir `dist-full`)
  - `scripts/check-budget.mjs` (takes the out dir as an argument, defaulting to `../../../planner`, and adds the leak check)
  - `src/main.ts`
  - `src/play/drive.ts`, `src/play/routes.ts` (context world, moving day)
  - `src/ui/panel.ts` (Moving day button, only when context is loaded)
  - `.gitignore` (add `_src/planner/dist-full/`)
- Test: `test/context.test.ts`

**Interfaces:**
- **Produces:**

  ```ts
  // context/types.ts
  export interface ContextShell { marker: 'FLOOR_CONTEXT_V1'; walls: Wall[]; openings: Opening[]; floors: Vec2[][]; lifts: { id: string; car: Vec2[]; door: { a: Vec2; b: Vec2 } }[]; lobby: Vec2; mainDoorOutside: Vec2 }
  export interface ContextWorld { shell: ContextShell; solids: Solid[]; bounds: { minX: number; minZ: number; maxX: number; maxZ: number } }
  export function contextWorld(s: ContextShell, plan: Plan): ContextWorld   // walls → solids; flat 8's own walls stay from FitWorld; outline becomes null
  // context/load.ts
  export async function loadContext(): Promise<ContextShell | null>
  ```

  `loadContext` is exactly this:

  ```ts
  if (import.meta.env.MODE !== 'full') return null;
  const mods = import.meta.glob<{ default: ContextShell }>('../../reference/floor-context.ts');
  const load = Object.values(mods)[0];
  return load ? (await load()).default : null;
  ```

- **Scripts:**
  - `dev:full` = `vite --mode full`
  - `build:full` = `vite build --mode full && node scripts/check-budget.mjs dist-full --allow-context`
  - `preview:full` = `vite preview --mode full --outDir dist-full`
- **Leak check:** `check-budget.mjs` without `--allow-context` fails if any output file contains `FLOOR_CONTEXT_V1` or `floor-context`.
- **The shell file (`reference/floor-context.ts`):**
  - Calibrated from `reference/floor-plan.jpg` by the same method as UNIT8.
  - Coordinates are in flat 8's plan frame, so the corridor face meets flat 8's main-door wall exactly.
  - Content: the other 7 flats' outer and partition walls and their main doors, the corridor, the lift lobby, 2 lifts and the stairwell.
  - Assumed lift sizes: `LIFT_DOOR_W`, `LIFT_DOOR_H` and `LIFT_CAR`.
  - **Never `git add` it.** The reviewer reads it directly from disk.
- **Rendering:** shell meshes in one plain material (walls `#d9d6cf`, floors `#bdb8ae`). Their wall tops get dark section caps in Orbit like flat 8's.
- **Moving day** (button visible only when context is loaded):
  - The body is set to carry the selected piece, the car is placed in the first lift car, and a route "Bring it home" from the lift car centre to the piece's position is computed and played.
  - **Flags, shown before driving:**
    - `h > LIFT_DOOR_H`, or `h > DOOR_H`: "Taller than the lift door / main door — must be tilted (not modelled)"
    - the footprint fits `LIFT_CAR` in neither orientation: "Doesn't fit inside the lift car"
  - In the public build, "Carry selected piece" starts at `mainDoorInside` (a point derived from UNIT8's main door) and Moving day is hidden.
- [ ] **Step 1: Write failing tests** in `test/context.test.ts` (fixture only):
  - `contextWorld` makes walls solid and sets `outline` to null.
  - Through the fixture, a route from the lift to flat 8's living room is `ok` for a person.
  - A 2200-high piece triggers the height flag.
  - A 2100 × 1400 piece fits the lift car rotated; 2200 × 1400 does not.
  - `loadContext()` returns null when `MODE` is not `full` (vitest `import.meta.env.MODE` is `test`).
- [ ] **Step 2: Run** `npx vitest run test/context.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Then calibrate `reference/floor-context.ts` from the floor-plan image.
- [ ] **Step 4: Run, all expected to pass:**
  - `npm test`
  - `npx tsc --noEmit`
  - `npm run build`: passes and reports no leak
  - `grep -rl FLOOR_CONTEXT_V1 ../../planner`: no output
  - `npm run build:full`: passes
  - `git status --short`: shows no `reference/` file
- [ ] **Step 5: Browser check** (controller, `npm run dev:full` on a second port):
  - the full floor renders
  - the car drives from the lobby to the main door
  - Moving day with a sofa plays or flags
  - the public dev server shows no shell
- [ ] **Step 6: Commit** `feat(planner): local-only complete floor and moving day` (without `reference/`)

### Task 9: Ship — budgets, privacy, docs and rebuild

**Files:**
- Modify:
  - `_src/planner/README.md` (new controls: C, N, E, Esc, WASD; routes; local full-floor commands; the privacy section adds the complete-floor rule)
  - `_src/planner/DESIGN-play.md` (status line `approved · implemented · <date>`)
  - the rebuilt `planner/`
- **Interfaces:** none new.

- [ ] **Step 1: Run checks**, all expected to pass:
  - `npm test`
  - `npx tsc --noEmit`
  - `npm run build`
  - Budget: initial ≤ 350 KB gzip and the `play` chunk ≤ 40 KB, with the numbers recorded in the README.
- [ ] **Step 2: Run privacy checks:**
  - `git grep -n -i -f _src/planner/reference/forbidden.txt`: empty
  - `git grep -n FLOOR_CONTEXT_V1 -- planner`: empty
  - `git ls-files _src/planner/reference`: empty
  - `git diff main -- index.html blog.html post.html 404.html css js data sitemap.xml robots.txt`: empty
- [ ] **Step 3: Browser check** (controller):
  - the WebGPU and `?webgl` paths
  - a mobile viewport (375×812): Drive by touch, the panel usable
  - draw calls < 150 with the car, doors and evening lights on
  - drag stays at 60 fps with a route shown
  - idle frames are zero
- [ ] **Step 4: Commit** the rebuilt `planner/` and the docs: `build(planner): rebuild with play, routes and looks`. **Do not push.**
