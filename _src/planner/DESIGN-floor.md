# Whole-floor planner — design

Status: approved · implemented · 2026-12-18 · follows DESIGN-play.md (implemented) and the "complete floor is public" change (5e4c11f)

## Intent

The owner wants the planner to treat every flat on the floor the way it treats their own: every room traced from the brochure and named as the brochure prints it, with its floor finish, real doors that open, windows, balconies, wall paint and furniture. Each flat carries its brochure number (Flat 1 to Flat 8), shown publicly. The core (lifts, staircases, shafts, voids, corridor) gets its brochure names in the view and a realistic look.

Why: the owner walks and drives across the whole floor now (Walk and Drive leave the flat through the main door), and the other flats are bare walls with gaps. They want the floor to read as the building it is, and to be able to plan in any flat.

## Goals

1. One plan for the whole floor: 8 flats + corridor + core, used by every system (shell, fit, doors, Walk, Drive, routes, paint, floors, furniture, where-am-I, measure).
2. Every flat follows its own plan as the brochure PDF draws it (owner: "every flat should [have] their own plan as mentioned in the pdf"): each flat's rooms, walls, doors, swings, windows and fixtures traced from its own drawing, not copied from another flat. Rooms named in the brochure's words, with floor finishes like the owner's flat (wood bedrooms, tile wet rooms and kitchen, etc.).
3. Every flat's doors have leaves that swing (E / click / tap), as in the owner's flat; windows, French doors and ventilators are real openings with glass; balconies and service ledges are slabs.
4. Paint, floor finishes and furniture work in any room of any flat. A layout covers the whole floor. The other flats start empty: the brochure's drawn furniture is not placed (owner: the user places furniture later).
5. Flat numbers 1–8 as the brochure prints them, shown publicly: in the where-am-I label ("Flat 3 · Bedroom-I") and as floating labels over each flat in Top and Orbit.
6. Core objects named in the view as the brochure names them: Lift, Staircase, Fire shaft, Electrical shaft (ELE-SH), EB panel, Communication shaft (COM-SH), Open to sky, Lift lobby, Corridor.
7. A realistic core: lift entrances with brushed-steel two-panel doors and frames; lift cars with steel interiors; staircases with real flights of steps, a mid landing and a handrail; voids open to the sky with a railing; shafts closed with a steel access door.

## Non-goals

- Other floors, the roof, the exterior façade beyond walls/windows already drawn.
- Per-flat ownership or permissions; any flat can be edited.
- Mirroring or copying that the brochure does not draw: where two flats differ on the drawing (mirrored left/right columns, balconies on different sides, different door swings or room sizes), the plan differs the same way.
- Animated lifts (doors and cars stay still; Moving day keeps using the lift cars as start points).
- The brochure's drawn furniture.

## Anti-goals (a failure even if it works)

- The owner's saved layouts (paint, floors, pieces in "Plan A" etc.) change or break. Their flat keeps its ids and coordinates, so every stored key still means what it meant.
- Anything that does not fit reads as fitting (the play design's anti-goal #1 still holds: one set of solids for fit, car, Walk, routes).
- A forbidden term (git-ignored reference/forbidden.txt) appears in the repo or the public build.
- The page becomes unusably slow: idle frames must stay 0 (render on demand), initial JS ≤ 350 KB gzip, and Orbit/Walk must stay smooth on a mid-range laptop and phone.

## Constraints

- Stack unchanged: three.js 0.187 WebGPU (WebGL2 fallback), TSL, Vite 8, Vitest, TS strict, plain DOM UI. Units: mm in plan, metres in world.
- The owner's flat stays at the plan origin with its current ids (rooms `living`, `bed1`…, walls `top-bed1`…, openings `door-main`…). The other flats' ids are prefixed by their number: `f1-living`, `f1-top-bed1`, `f1-door-main`, … Core ids are prefixed `core-`.
- Layout format: v2 stays readable. Keys for other flats are simply new keys. Validation (serialize.ts) accepts the whole floor's room and face ids.
- Public: flat numbers 1–8 (owner's decision, 2026-12-18). Still never public: the brochure image, building/block/floor/address identifiers (forbidden.txt). The build's leak check keeps checking forbidden terms; the local flat-labels file and mode "full" labels retire.
- Geometry is calibrated from the brochure at 19.05 mm per px, as the context shell already is (src/context/floor.ts); the brochure image stays in the git-ignored reference/ folder and is read only by builders on this machine.

## Approaches (the owner chose A)

- **A. One plan for the whole floor (chosen).** The building becomes one `Plan` with every room, wall, opening, obstacle and slab, plus flat and core metadata. Everything that takes a plan works across the floor; layouts cover the floor. Costs: evening lamps and the sun's shadow must be managed for a building-sized scene (see Lighting); panels listing rooms must group by flat.
- B. One plan per flat with a flat picker. Lighter per view, but painting or furnishing another flat needs a switch, and flats not being edited show no paint or furniture. Rejected: the owner wants everything to apply to all rooms at once.
- C. Keep the context shell and add rooms to it. Rejected: two parallel geometry systems, and doors/paint/fit would need a second path.

## The design

### The floor plan (src/plan/floor/)

- `Plan` gains `flats: { id: string; number: number; poly: Vec2[]; entry: string }[]` (id `own` for the owner's flat, `f1`…`f7` for the others; `number` is the brochure's 1–8; `entry` is the main door's opening id) and `core: CoreObject[]` (below). `Room` gains `flat: string | null` (null for the corridor and core). `RoomId` becomes `string` (the closed union goes; the owner's ids stay as constants in unit8.ts).
- **Each flat traced from its own drawing.** Each of the 8 flats is its own plan fragment (rooms, walls, openings with swings, obstacles, slabs) traced from that flat's drawing on the brochure's typical-floor plan (the PDF's floor page, the same image as reference/floor-plan.jpg) at 19.05 mm per px. Shared helpers may build a flat from a measured description (e.g. "mirror of flat 8 about its vertical axis, balcony on the top edge"), but only where the drawing shows exactly that, and every flat has its own test that checks its door count, its window count and, for plain rectangular rooms, its room sizes against the sizes the brochure prints in that flat (e.g. "MASTER BEDROOM 14'-0\" X 11'-4\"") within ±100 mm. Where the drawing and a printed size disagree, the drawing wins (printed sizes are rounded; L-shaped and open-plan rooms such as Dining / Living are not size-checked). Flat 8 (UNIT8) is exempt from the size check: it stays as it is.
  - The four larger flats (1, 4, 5, 8) and the four smaller flats (2, 3, 6, 7) each follow their own drawing. The drawing keeps the same left-to-right room order in both columns (it is not mirrored); the living row's balcony and entry swap sides between the columns, and the top flats (4, 5) have a balcony the bottom ones (1, 8) do not. Where any description here and the drawing disagree, the drawing wins. The owner's flat (8) is UNIT8 as it stands.
  - The walls already traced in src/context/floor.ts are a starting point only; where they were built by copying (types A/B) they are re-checked against each flat's own drawing.
- `buildFloor(): Plan` places each flat's fragment (prefixing ids), adds the corridor and core rooms and walls (from src/context/floor.ts), and returns the one plan. `FLOOR` is the result, built once at start-up (pure, deterministic, unit-tested).
- Room names as each flat's drawing prints them ("Bedroom-I", "Dining / Living", "Master bedroom", "Toilet", "Kitchen", "Store", "Utility", "Balcony"); where a flat has two toilets they are told apart as the owner's flat does ("Toilet (Bedroom I)"). The owner's flat keeps its current names.

### The core (CoreObject)

`{ id; kind: 'lift' | 'stair' | 'shaft-fire' | 'shaft-ele' | 'eb-panel' | 'shaft-com' | 'void'; name: string; poly: Vec2[]; door?: { a: Vec2; b: Vec2 } }`. Names as the brochure prints them, spelled out: "Lift", "Staircase", "Fire shaft", "Electrical shaft", "EB panel", "Communication shaft", "Open to sky". Lift cars (LIFT_CAR) stay where src/context/floor.ts puts them; Moving day keeps starting at the lobby lift.

### Rendering

- The shell code renders the floor plan as it renders the flat today (walls merged into one mesh; glass; floors per room; ceiling in Walk; obstacles; slabs). Floors: one mesh per room is kept if draw calls stay under budget; otherwise floors merge per finish with per-room colour attributes (builder's call, measured).
- Door leaves for every swing door (existing doorState / doors.ts, now ~70 doors).
- **Core look:** lift entrance = steel frame + two brushed-steel panels (closed) on the lift's door line; lift car interior steel walls and floor; staircase = two flights of steps (riser 150 mm, tread 280 mm, as fits the well) with a mid landing and a 900 mm handrail, built as merged geometry; void = no floor or ceiling, a 1 m railing at its edge, open to the sky; shafts closed with a steel access door drawn on the corridor face.
- **Labels:** HTML labels over each flat ("Flat 3") and each core object (its name) in Top and Orbit, hidden in Walk; positioned by the existing overlay/label code, fading when small. The where-am-I label uses the plan: "Flat N · Room" in a flat, the core object or "Corridor" / "Lift lobby" outside.

### Lighting and shadows

- Evening: room lights go to the rooms nearest the point of interest (the walker in Walk; the car while driving; otherwise the orbit target), up to MAX_POINT_LIGHTS, re-assigned when that point moves to another room (no per-frame churn). Lamp pieces get leftover slots as now.
- Sun shadow: the shadow camera is fitted to the flat of interest (the flat at the point of interest, or the owner's flat), re-fitted when it changes, so shadows stay as sharp as today where you are looking. Elsewhere, no sun shadows (acceptable: the far flats are seen small).

### Panels

- Rooms list and Floors section group by flat ("Flat 8 (yours)", "Flat 1" … "Corridor and core"), each group collapsible, the owner's flat open by default.
- Paint: picking any wall face in any flat works as now.
- Add piece: the new piece goes to the room at the view's focus (as today: room centre), falling back to the owner's living room.
- Walk starts in the owner's living room as today. Drive keeps its starts (lobby on the full floor).
- Doors: every door still starts closed (session state, never saved). In Walk, walking into a closed door opens it (as E would), so the walker never sticks at a flat's entrance; a door that cannot open (a piece in its swing) says so as today. Drive and routes are unchanged: the car stops at closed doors and a click opens them; routes treat doors as open leaves at 90° (as today).

### Fit, Walk, Drive, routes

- One fit world from the floor plan: walls, obstacles, door swings, slabs; the outline becomes the building's outline. Walk no longer needs the context world or a separate outline switch; Drive and routes use the same plan. The context shell (src/context/*) retires once the floor plan covers it (lift and Moving day checks move to the floor plan's core).
- Performance guard: the route grid covers the building (it already does on the complete floor).

### Privacy

- forbidden.txt check stays (build leak check + pre-commit grep). Flat numbers 1–8 are public. The flat-labels local file and its loader retire; README's privacy section is updated with the owner's decision.

## Left to the builder

- Exact room and opening coordinates of each flat, traced from its own drawing at 19.05 mm/px, and checked against the room sizes printed in that flat.
- Stair flight geometry within each stairwell's measured box.
- Whether floors merge (measure draw calls first).
- Label styling within the existing panel look (Day/Evening themes).

## Success looks like

- Walking from the owner's flat across the corridor into Flat 3, the label reads "Flat 3 · Bedroom-I" in the bedroom; its door opens with E; its walls can be painted and a bed placed and fit-checked there.
- In Orbit, each flat shows its number and the lifts, staircases and shafts show their names; the lift doors look like steel lift doors and the stairs have steps.
- The owner's existing layouts load unchanged.
- Initial JS ≤ 350 KB gzip, idle frames 0, tests green, no forbidden terms anywhere.
