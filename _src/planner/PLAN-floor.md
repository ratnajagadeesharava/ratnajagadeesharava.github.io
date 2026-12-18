# Flat Planner: the whole floor as one plan (implementation plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every flat on the floor a first-class part of the planner: each flat traced from its own drawing, rooms named as printed, real doors, windows and balconies, paint, floors and furniture in any room, public flat numbers 1–8, and a named, realistic core (lifts, staircases, shafts, voids).

**Architecture:** One `Plan` (`FLOOR`) for the whole floor replaces `UNIT8` as the app's plan. The owner's flat is UNIT8 unchanged at the origin (ids unprefixed); the seven other flats are plan fragments with ids prefixed `f1-`…`f7-`, placed by `buildFloor()`; the corridor and core are rooms/walls prefixed `core-`, plus `CoreObject`s. Every system that already takes a plan (shell, fit, doors, Walk, Drive, routes, paint, floors, measure) is fed `FLOOR`. The context shell (`src/context/*`) retires; its geometry moves into the floor plan.

**Tech Stack:** three 0.187 (`three/webgpu`, `three/tsl`, `three/addons`), Vite 8, Vitest 5, TypeScript 5 strict. No new dependencies.

**Spec:** `_src/planner/DESIGN-floor.md` (approved 2026-12-18). It builds on `DESIGN.md` and `DESIGN-play.md`. Read DESIGN-floor in full; where this plan and the spec disagree, the spec wins.

## Global Constraints

Every rule in `PLAN.md` and `PLAN-play.md` "Global Constraints" still holds (paths, branch `planner`, never commit `reference/` or `node_modules`, the forbidden terms, page metadata, untouched portfolio pages, mm units, three.js import rules, `git add <paths>` only, no git worktrees), with these changes and additions:

- **Flat numbers 1–8 are public** (owner's decision, 2026-12-18). The forbidden terms in the git-ignored `reference/forbidden.txt` are still never committed and never in the build: before every commit run the forbidden-term check on the diff and commit message without printing the terms (`node` one-liner reading the file, as `scripts/check-budget.mjs` does), and expect 0 hits.
- **Brochure → flat numbers:** the floor.ts keys map as `sw`→1, `w2`→2, `w3`→3, `nw`→4, `ne`→5, `e3`→6, `e2`→7, owner's flat→8. Flat ids: `f1`…`f7`, and `own` for flat 8.
- **The owner's flat is UNIT8 unchanged:** same ids, same coordinates, same names. A layout saved before this plan loads and renders identically (wall colours, floors, pieces).
- **Every flat follows its own drawing** on `reference/floor-plan.jpg` (the PDF's only page) at 19.05 mm per px, origin as `src/context/floor.ts` defines it (`X(px) = (px - 919.5) × 19.05`, `Z(py) = (py - 2132.5) × 19.05`). The drawing is not mirrored between columns: same left-to-right room order; the living row's balcony and entry swap sides between the columns; flats 4 and 5 have the top balcony, 1 and 8 do not. Where any text and the drawing disagree, the drawing wins.
- **Room names** as each flat's drawing prints them ("Bedroom-I", "Bedroom-II", "Dining / Living", "Master bedroom", "Toilet", "Kitchen", "Store", "Utility", "Balcony"); two toilets in one flat are told apart as UNIT8 does ("Toilet (Bedroom I)"). Core names: "Corridor", "Lift lobby", "Lift", "Staircase", "Fire shaft", "Electrical shaft", "EB panel", "Communication shaft", "Open to sky".
- **No brochure furniture.** Other flats start empty.
- **Budgets:** initial JS ≤ 350 KB gzip; draw calls < 150 in Orbit with the whole floor in view (measure with `renderer.info.render.drawCalls` or a counted traversal; report the number); idle frames 0 (render on demand); `flatOutline(FLOOR)` and `buildFitWorld(FLOOR)` each < 50 ms in Vitest on this machine.
- **Doors** start closed (session state). In Walk, walking into a closed door opens it.

## Review Focus

1. **A layout saved before this plan** (v2, owner's flat keys only, pieces in the owner's flat) loads, validates and renders the same; its wall-colour and floor keys still apply to the same faces/rooms. Test in Task 4.
2. **A piece dragged into another flat or the corridor** is fit-checked against that flat's walls, doors and fittings (not flagged "outside the flat"); a piece straddling an exterior wall is still `hit` "outside the flat". Test in Task 4.
3. **Two flats sharing a wall** (flats 7/8, 2/3, etc.): painting one side changes only that flat's face; ids stay unique across the floor. Test in Task 3.
4. **Walking from the owner's flat into each other flat** with doors closed: the walker opens each door it walks into and reaches every flat's living room; it never leaves the building. Test in Task 5.
5. **Evening with the walker deep in another flat:** that flat's rooms are lit, not the owner's; the light count never exceeds MAX_POINT_LIGHTS. Test in Task 6.

---

### Task 1: Plan model for many flats

**Files:**
- Modify: `src/plan/types.ts`, `src/plan/unit8.ts`, and every file the compiler then flags (`src/plan/derive.ts`, `src/fit/fit.ts`, `src/layout/types.ts`, `src/layout/serialize.ts`, `src/render/shell.ts`, `src/ui/paint.ts`, `src/ui/rooms.ts`, `src/ui/addPiece.ts`, …)
- Test: `test/plan.test.ts`

**Interfaces:**
- Produces: `type RoomId = string`; `Room.flat: string | null`; `Plan.flats: FlatInfo[]`; `Plan.core: CoreObject[]` with
  - `interface FlatInfo { id: string; number: number; poly: Vec2[]; entry: string }` (`entry` = main-door opening id)
  - `interface CoreObject { id: string; kind: 'lift' | 'stair' | 'shaft-fire' | 'shaft-ele' | 'eb-panel' | 'shaft-com' | 'void'; name: string; poly: Vec2[]; door?: { a: Vec2; b: Vec2 } }`
  - `UNIT8.flats = [{ id: 'own', number: 8, poly: flatOutline(UNIT8-without-flats), entry: 'door-main' }]`, `UNIT8.core = []`, every UNIT8 room `flat: 'own'`.
  - `mainDoorInside(plan)` (drive.ts) uses `plan.flats.find(f => f.id === 'own')?.entry ?? 'door-main'`.

- [ ] **Step 1:** Test: `UNIT8.flats` has one flat `own` numbered 8 with entry `door-main`; every UNIT8 room has `flat === 'own'`; `UNIT8.core` is empty. Run, see it fail.
- [ ] **Step 2:** Implement the types and UNIT8 fields; widen `RoomId`; drop the `'living'` literal fallback typing in addPiece (keep the value). `npx tsc --noEmit` clean.
- [ ] **Step 3:** `npm test` all green (no behaviour change). Commit `feat(planner): plan model for many flats`.

### Task 2: The large flats 1, 4, 5 from their drawings

**Files:**
- Create: `src/plan/floor/place.ts` (`placeFlat`), `src/plan/floor/large.ts` (flats 1, 4, 5)
- Test: `test/floorFlats.test.ts`

**Interfaces:**
- Produces: `placeFlat(src: Plan, o: { id: string; number: number; dx: number; dz: number; swapLiving?: boolean; topBalcony?: boolean }): Plan` — returns a fragment: every id prefixed `${o.id}-`, every point moved by (dx, dz), rooms `flat: o.id`, `flats: [{ id, number, poly, entry: \`${o.id}-door-main\` }]`, `core: []`. `swapLiving` reproduces the drawing's swapped living row (entry wall on the right, balcony recess on the left; main-door swing and the French door move with it) exactly as `typeA(…, 'right')` in `src/context/floor.ts` does for walls; `topBalcony` adds the top balcony slab + French/door opening drawn at Bedroom-II for flats 4 and 5.
- Produces: `FLAT1`, `FLAT4`, `FLAT5: Plan` fragments (offsets from `src/context/floor.ts`: flat 1 = `sw`, 4 = `nw`, 5 = `ne`).

- [ ] **Step 1:** View `reference/floor-plan.jpg` flats 1, 4, 5 against flat 8. Write tests per flat: number; 13 rooms (as UNIT8) plus a top balcony for 4 and 5; door count equals UNIT8's swing doors; window/French/vent counts as drawn; every room's size equals UNIT8's same room (they are copies on the drawing) within 1 mm; flat 1 and 4 main door on the corridor side (x greater than the flat's living-room centre); every id starts with the flat id; room names equal UNIT8's.
- [ ] **Step 2:** Run, see them fail. Implement `placeFlat` and the three flats. Where the drawing shows a difference from flat 8 that the options do not cover (a swing, a window), model it in that flat and add a test line naming it.
- [ ] **Step 3:** Tests green; `npx tsc --noEmit`. Commit `feat(planner): flats 1, 4 and 5 from their drawings`.

### Task 3: The smaller flats 2, 3, 6, 7 from their drawings

**Files:**
- Create: `src/plan/floor/small.ts` (a traced fragment for flat 7 = `e2`, and flats 2, 3, 6 placed from it with `placeFlat` options where the drawing shows exactly that, or traced separately where it does not)
- Test: `test/floorFlats.test.ts`

**Interfaces:**
- Produces: `FLAT2`, `FLAT3`, `FLAT6`, `FLAT7: Plan` fragments. Rooms (ids before prefix): `bed1` "Bedroom-I", `bed2` "Bedroom-II", `toilet1` "Toilet" (shared, between the bedrooms), `living` "Dining / Living", `master` "Master bedroom", `toiletM` "Toilet (Master)", `kitchen` "Kitchen", `utility` "Utility", `balcony` "Balcony", and the circulation areas the drawing leaves (e.g. `passage`) named as UNIT8 names them. Walls from `TB` in `src/context/floor.ts` as the starting point; doors with swings as drawn (main 1050, bedrooms 900, toilets 750, utility 750); windows, the balcony French door and toilet ventilators as drawn; obstacles: kitchen counter + sink, WC + basin per toilet; slabs: balcony, service ledges.

- [ ] **Step 1:** Tests per flat (rectangular rooms only, printed sizes, ±100 mm, either orientation): Bedroom-I 12'-10" × 10'-0"; Bedroom-II 11'-9" × 10'-0"; Toilet 5'-11" × 6'-8"; Master bedroom 14'-0" × 10'-4"; Toilet (Master) 5'-11" × 6'-11"; Kitchen 10'-6" × 6'-7"; Utility 10'-6" × 3'-5"; Balcony 3'-11" × 10'-0". Plus: door count, window count, flat number, main door on the corridor side, ids prefixed; **shared walls**: no face id appears in two flats (`wallFaces` over flats 2+3 and 6+7 merged: ids unique).
- [ ] **Step 2:** Run, see them fail. Trace flat 7 from the drawing; place/trace 2, 3, 6. Where drawing and a printed size disagree beyond tolerance, keep the drawing and replace that size assertion with the measured value plus a comment quoting the printed size.
- [ ] **Step 3:** Green; tsc clean. Commit `feat(planner): flats 2, 3, 6 and 7 from their drawings`.

### Task 4: buildFloor — corridor, core and the one plan

**Files:**
- Create: `src/plan/floor/core.ts` (corridor + lobby rooms, core walls and openings moved from `src/context/floor.ts`, `CoreObject`s, lift cars), `src/plan/floor/index.ts` (`buildFloor`, `FLOOR`)
- Modify: `src/plan/derive.ts` (`flatOutline` fast enough for the floor), `src/layout/defaults.ts`, `src/layout/serialize.ts` (room and face ids from `FLOOR`)
- Test: `test/floor.test.ts`, `test/layout.test.ts`, `test/fit.test.ts`

**Interfaces:**
- Produces: `buildFloor(): Plan`, `FLOOR: Plan` = UNIT8 + FLAT1…FLAT7 + core, concatenated; `FLOOR.flats` has 8 entries numbered 1–8; `FLOOR.core` lists every core object with its brochure name; corridor rooms `core-corridor` "Corridor" (finish `marble`), `core-lobby` "Lift lobby" (`marble`), staircases and lift cars as rooms only if walkable (`core-stair1`, `core-stair2` "Staircase", finish `cement`; `core-lift-a`, `core-lift-b` "Lift", finish `cement`), `flat: null`.
- Produces: `FLOOR.core` lifts carry `door` (from the context shell's `lifts`); `liftOf(plan, id)`, `lobbyPoint(plan)`, `mainDoorOutside(plan)` helpers in `src/plan/floor/core.ts` replacing `ContextShell.lifts/lobby/mainDoorOutside`.
- `FACE_IDS` and serialize's `ROOM_IDS` come from `FLOOR`.

- [ ] **Step 1:** Tests: ids unique across FLOOR (rooms, walls, openings, obstacles, slabs, faces); every room is in exactly one flat (point-in-flat-poly of its centre) or `flat: null`; 8 flats numbered 1–8; core names as listed in Global Constraints; `flatOutline(FLOOR)` and `buildFitWorld(FLOOR)` each < 50 ms; a v2 layout made with UNIT8 keys (`defaultLayout()` from before, plus a saved fixture with a wall colour on `top-bed1:L`, a floor on `living`, a piece in the owner's living room) validates against FLOOR and keeps every key; Review Focus 2 (a piece inside flat 3's Bedroom-I is `ok`; one straddling flat 3's exterior wall is `hit` "outside the flat").
- [ ] **Step 2:** Run, see them fail. Implement core.ts, index.ts; make `flatOutline` fast (e.g. bounding-box prefilter per shape, or rasterising shapes into the cell grid instead of testing every shape per cell). Update defaults/serialize.
- [ ] **Step 3:** Green; tsc clean. Commit `feat(planner): the floor as one plan`.

### Task 5: Switch the app to FLOOR; retire the context shell; Walk opens doors

**Files:**
- Modify: `src/main.ts`, `src/render/renderer.ts` (default plan FLOOR), `src/views/walk.ts`, `src/views/walkCollision.ts`, `src/play/drive.ts` (start at the lobby from `lobbyPoint(FLOOR)`), `src/play/routes.ts` (Moving day from `FLOOR.core` lifts; `liftFlags`/`liftPose`/`fitsLiftCar` move to `src/plan/floor/lift.ts`), `src/ui/whereAmI.ts` (names from `plan.flats` + rooms + core: "Flat N · Room", core names, "Corridor"), `scripts/check-budget.mjs` (drop `flat-labels`; keep the forbidden-term check), `package.json`/`vite.config.ts`/`tsconfig.full.json` (drop mode `full` scripts if nothing else needs them)
- Delete: `src/context/*`, `test/context.test.ts` (move its lift tests to `test/lift.test.ts`), `test/fixtures/context-fixture.ts`, the `flat-labels` loader
- Test: `test/walkFloor.test.ts`, `test/whereAmI.test.ts`, `test/lift.test.ts`, `test/walk.test.ts`

**Interfaces:**
- Consumes: `FLOOR`, `lobbyPoint`, `mainDoorOutside`, lift helpers (Task 4).
- Produces: `walkBump(pos: Vec2, delta: Vec2, leaves: { id: string; poly: Vec2[] }[], r?): string | null` in walkCollision.ts — the id of the closed leaf the move walks into (replaces `doorInWay`'s boolean); Walk calls `toggle(id)` (through a new `onDoor(id)` option on `createWalk`) when a closed door is bumped, and shows the existing "can only open N°" flash when it cannot.

- [ ] **Step 1:** Tests: Review Focus 4 — from the owner's living room, for each flat 1–7, walking toward that flat's living-room centre through waypoints (own main door → corridor → that flat's main door), with every door starting closed and a test `onDoor` that opens the bumped door (sets its leaf to 90°), reaches that flat's living room; the walker never leaves `flatOutline(FLOOR)`. whereAmI: "Flat 8 · Kitchen" in the owner's kitchen, "Flat 3 · Bedroom-I" in flat 3's, "Corridor", "Lift lobby", "Staircase". Lift tests carried over from context.test.ts unchanged in meaning.
- [ ] **Step 2:** Run, see them fail. Implement: main.ts builds everything from FLOOR (shell, fit world, doors, leaves, measure, where-am-I); drop the context branch; Walk world = FLOOR walls + obstacles + leaves, outline `flatOutline(FLOOR)`.
- [ ] **Step 3:** `npm test`, `npx tsc --noEmit`, `npm run build` (budget + leak check pass). Controller browser check follows. Commit `feat(planner): the app runs on the whole floor; Walk opens doors`.

### Task 6: Panels, lights and shadows for a building

**Files:**
- Modify: `src/ui/rooms.ts`, `src/ui/paint.ts` (`mountFloors`), `src/ui/addPiece.ts`, `src/render/mood.ts`, `src/render/lights.ts`, `src/main.ts` (point of interest)
- Test: `test/panel.test.ts`, `test/mood.test.ts`

**Interfaces:**
- Produces: `groupRoomsByFlat(plan): { title: string; rooms: Room[] }[]` — "Flat 8 (yours)" first, then "Flat 1"…"Flat 7", then "Corridor and core"; Rooms list and Floors section render one collapsible group each (`<details>`), the owner's open.
- Produces: `litRoomsNear(plan: Plan, p: Vec2, max: number): Room[]` (mood.ts) — the rooms of the flat containing p (or nearest flat), then nearest rooms by centre distance, excluding balconies, at most `max`; `applyMood`/`syncMoodPieces` take `poi: Vec2` in `MoodContext`; main.ts updates the point of interest (walker in Walk, car while driving, else the orbit/top target) and re-applies lights only when `litRoomsNear` returns a different set.
- Produces: `fitSunShadow(b: Bounds)` (lights.ts): shadow camera fitted to the point of interest's flat poly bounds; called when that flat changes.
- addPiece: the default room is the room at the view's focus (camera target), else the owner's living room.

- [ ] **Step 1:** Tests: grouping order and titles; Review Focus 5 (`litRoomsNear` with p in flat 3's bedroom returns flat 3's non-balcony rooms first, never more than MAX_POINT_LIGHTS, none of the owner's flat unless slots remain after flat 3's).
- [ ] **Step 2:** Run, see them fail. Implement.
- [ ] **Step 3:** Green; tsc; build. Commit `feat(planner): rooms grouped by flat; lights and sun follow you`.

### Task 7: The core's look, labels, and draw calls

**Files:**
- Create: `src/render/core.ts` (lift entrances and cars, staircases, void railings, shaft access doors), `src/render/labels.ts` (flat numbers and core names in Top/Orbit)
- Modify: `src/render/shell.ts` (floors merged so draw calls stay < 150; no floor/ceiling over voids), `src/render/doors.ts` (leaves merged or instanced if needed for draw calls), `src/main.ts`
- Test: `test/coreLook.test.ts`, `test/shell.test.ts`

**Interfaces:**
- Produces: `buildCore(plan: Plan): { root: Group; dispose(): void }` — per lift: a steel frame (50 mm, `#9aa0a6`, metalness 0.8, roughness 0.35) and two closed brushed-steel panels on the door line, car interior steel walls; per staircase: two flights (riser 150 mm, tread 280 mm, as many steps as fit the well's length, a mid landing at half height), a 900 mm handrail; per void: a 1000 mm railing on its edge; per shaft: a steel access door drawn on its corridor face. All geometry merged per material.
- Produces: `createFloorLabels(viewer, plan, root: HTMLElement): { update(): void }` — HTML labels "Flat N" at each flat's centre and each core object's name at its centre, shown in Top and Orbit, hidden in Walk; they fade out when the projected flat is under ~60 px wide.

- [ ] **Step 1:** Tests: `buildCore(FLOOR)` makes stair steps whose count × 150 mm ≈ floor-to-floor at mid landing logic (each flight rises CEILING/2 within ±150); every lift gets 2 panels; mesh count per material ≤ 1 (merged); shell floors over the whole floor use ≤ 10 meshes; no floor mesh covers a void.
- [ ] **Step 2:** Run, see them fail. Implement; measure draw calls in Orbit with the floor in view (report the number in the commit message; must be < 150).
- [ ] **Step 3:** Green; tsc; build. Commit `feat(planner): lifts, stairs and shafts look real and are named; flat numbers in the view`.

### Task 8: Docs and rebuild

**Files:**
- Modify: `README.md` (whole floor, flat numbers public, retired full mode, budgets table, privacy section), `DESIGN-floor.md` (status "approved · implemented · <date>")
- Rebuild: `<repo>/planner/` (`npm run build`)

- [ ] **Step 1:** Update docs; `npm test`, `npx tsc --noEmit`, `npm run build` (budget ≤ 350 KB, leak check OK).
- [ ] **Step 2:** Forbidden-term check on the whole branch diff since `fa34786` and its commit messages: 0 hits. `git ls-files _src/planner/reference` empty.
- [ ] **Step 3:** Commit `docs(planner): whole floor` and `build(planner): rebuild for the whole floor` (planner/ only).
