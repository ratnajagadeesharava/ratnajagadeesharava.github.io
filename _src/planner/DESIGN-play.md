# Flat Planner: play, routes and looks (design)

Status: approved · implemented · 2026-12-17
Builds on `DESIGN.md`. Everything there still holds unless this file says otherwise.

## Intent

The owner wants the planner to feel like a game, with interactive things to play with. The point of the play is **planning**, not entertainment (owner's answer).

Every interactive piece answers a real move-in question:
- Can a person, a wheelchair or a robot vacuum get through here?
- Can the sofa be carried from the lift to the living room?
- Does the wardrobe door hit the bed?

The owner also asked for a nicer look and for the complete floor to be shown.

## Goals

1. **A drivable car**
   - **Size:** its footprint is one of the body presets, or the selected piece:

     | Preset | W × D × H (mm) |
     |---|---|
     | Person | 600 × 450 × 1700 |
     | Person with tray | 750 × 450 × 1700 |
     | Wheelchair | 700 × 1100 × 1300 |
     | Robot vacuum | 350 × 350 × 100 |
     | Custom | the owner's sizes |
     | Carry the selected piece | that piece's W × D × H |

   - **Steering:** it follows the mouse across the floor, or WASD / arrow keys, or a dragged finger on touch.
   - **Collisions:** it bumps into and slides along walls, fixtures, furniture and closed doors. It uses the same footprints the fit check uses.
   - **Feedback:** it leaves a fading trail and shows **the narrowest gap it has squeezed through**, e.g. "Narrowest 2′ 4″ · bed ↔ wardrobe".
2. **Doors you can open.**
   - Clicking a door swings it open or shut, animated.
   - A closed door blocks the car.
   - A door leaf that would hit furniture stops at the furniture and turns red. Furniture in a door's swing zone already turns red today.
3. **Wardrobe and cabinet fronts.**
   - Any piece can have a front: hinged doors (1–4 leaves), sliding doors, or drawers (with a pull-out depth).
   - The front's swing or pull-out zone is drawn in front of the piece and checked like a door swing. Something in the way turns both pieces red, with a reason ("Wardrobe doors hit Bed").
   - An "Open" toggle animates the doors or drawers.
4. **Daily routes.**
   - Pick a start and an end (click two floor points, or pick rooms).
   - The planner finds the shortest path that the current body fits through. It shows the path, its length and the narrowest point.
   - If the body can't get through, it shows "Doesn't fit" and marks the blocking spot.
   - "Play" makes the car drive the route.
   - Named routes, such as "Bed → toilet" or "Front door → kitchen", are saved with the layout and re-checked live as furniture moves.
5. **Moving day (local only, see 7).**
   - The body is set to "Carry the selected piece".
   - The car drives from the lift, along the corridor and through the main door to the piece's spot.
   - The run is flagged if the piece is taller than a door (2100) or the lift door, or wider than the lift door.
6. **Day and evening looks.** The owner picked A by day and B in the evening from the mockups.
   - **Day:**
     - bright and true to colour
     - soft long shadows and sun patches through the windows
     - a sky gradient outside, with a light glass panel UI
   - **Evening:**
     - a warm interior with a glowing ceiling light per room and glowing lamps
     - a dusk sky and darker wall shading, with a dark glass panel UI
     - a note that colours read warmer at night
   - **Toggle:** one Day / Evening switch in the header, which also restyles the panel.
7. **The complete floor, as a context shell, local only** (owner's answer).
   - **What's in it:** the other 7 flats, the corridor, lift lobby, lifts and stairwell are built as walls, doors and plain floors. They can't be furnished or painted.
   - **What it's for:** the car can drive in them, and your windows see the neighbouring walls and light.
   - **Where it appears:** only when the planner runs on the owner's machine. It never appears in the public `/planner/` build, and its geometry is never committed.

## Non-goals
- A physics engine, scoring, levels, sound or other game mechanics with no planning purpose.
- Furnishing or painting the other flats.
- Photoreal rendering (still).
- Tilting or rotating a carried piece in 3D, such as standing a sofa on end. Moving day checks footprint and height only, and says so.

## Anti-goals
- **The car or a route disagrees with the fit check.** If something reads as passable but isn't, the planner has failed. That is the planner's #1 anti-goal applied to motion.
- **Any trace of the complete-floor geometry in the public repo or the public build.**
- **Wasted work while nothing moves.** The GPU must still idle when nothing moves. Continuous frames run only while the car drives, a door or front animates, or a route plays.
- **Blowing the 350 KB gzip initial budget.**

## Approaches (owner picked 1)

1. **Chosen: reuse the fit engine and add a floor grid for routes.**
   - **Live driving:** the car's oriented box is swept against the same convex footprints and height bands that `fit/` uses. It stops on contact and slides along the surface.
   - **Routes and the narrowest gap:** a 25 mm occupancy grid of the floor, with solids widened by half the body's width, is searched with A*. A distance transform on the same grid gives the narrowest point.
   - **Cost:** no new dependencies.
2. **Rejected: a physics engine (Rapier, cannon).** It adds 200 KB to 1 MB or more, which breaks the budget. It also keeps a second copy of the collision world that can drift from the fit check.
3. **Rejected: grid only, with no live collision.** It's fine for routes, but driving moves in steps and gaps narrower than a cell get rounded.

## Design

### Car (`src/play/car.ts`, `src/play/drive.ts`)
- **Model:** a small, stylised rounded car built from procedural geometry; no model download.
  - It is scaled to the body's W × D.
  - A translucent footprint outline shows the body's true size underneath.
  - The H of the body counts for height bands. A robot vacuum (H 100) passes under a piece whose elevation is above 100, using the existing `elevation` field.
- **Drive mode:** the Drive button or the **C** key turns it on.
  - The car steers toward the cursor's floor point, with a top speed of about 1.5 m/s and smooth turning.
  - Keyboard: W/S drive, A/D turn. Arrow keys still nudge furniture, so they only steer while in Drive mode.
  - Touch: the car follows the finger.
  - Orbit moves to right-drag (and two-finger drag on touch) while Drive is on.
  - **Esc** leaves Drive mode.
- **Collision:**
  - Each frame the motion is split into sub-steps of 20 mm or less, so the car can't tunnel through a 115 mm wall.
  - On contact, the car slides along the contact normal.
  - It collides with walls, obstacles, pieces whose height band overlaps the body's, door leaves where they stand (an open leaf too) and open front zones.
  - Floor coverings (h ≤ 10 mm) don't block it, the same as the fit rule.
- **Narrowest gap:** while the car moves, the distance to the nearest solid is measured on both sides perpendicular to its heading (the same ray helper as the clearance check). The run's minimum is kept, along with the names of the two things on either side.
- **Trail:** the last 30 s of motion, drawn as one fading line.
- **The car is not part of `Layout`.** It is session state, so undo/redo never includes car moves.

### Doors (`src/play/doors.ts`)
- Each door `Opening` with a `swing` gets a leaf mesh hinged at the jamb. Today it is a gap and a swing arc.
- **Open state is session state:** everything starts closed and resets on reload.
- Clicking a leaf (in Top, Orbit or Walk, and while driving), or pressing **E** in Walk near a door, toggles it. The leaf animates over 0.4 s.
- **Blocked leaf:** if the sweep would hit a piece, the leaf stops at the contact angle, the piece and leaf flash red, and the reason line says "Main door can only open 62°".
- Walk-mode collision includes every leaf where it stands; a fully open leaf is still a solid.
- Routes treat every door as open; a route ignores doors' current state.

### Fronts (`src/play/fronts.ts`, `Piece.front`)
- **Schema:** `front?: { kind: 'hinged' | 'sliding' | 'drawers'; leaves?: 1|2|3|4; depth?: number }`, on the piece's local +z face.
- **Zones:**

  | Kind | Zone |
  |---|---|
  | `hinged` | `leaves` quarter-discs, radius `w / leaves` |
  | `drawers` | a `w × depth` rectangle (default `depth = d − 50`) |
  | `sliding` | no zone |

- **Fit:** zones are checked like door swings against walls, obstacles, other pieces and other zones. A zone has a band from the piece's elevation to elevation + h. A blocked zone makes both pieces red and gives a reason.
- **Selected form:** gets a "Front" row with kind, leaves and depth, plus an "Open" toggle. "Open" is session state and animates.

### Routes (`src/play/grid.ts`, `src/play/route.ts`)
- **Grid:**
  - 25 mm cells, built over the flat outline. On the local build it also covers the context shell.
  - It is rebuilt lazily when the layout or the body changes, with the rebuild debounced to 150 ms.
  - Solids are rasterised from the same footprints as fit: walls, obstacles and pieces in the body's height band. Routes treat every front as closed (no front zones); Play stops at an open front. Doors are treated as fully open, with each open leaf a solid where it stands at 90°.
- **Distance transform:** an exact Euclidean distance transform (Felzenszwalb) in mm.
  - A cell is passable if its distance is greater than or equal to half the body's width.
  - A turning margin uses half the body's diagonal only at the start and end cells; otherwise the body is treated as aligned to its direction of travel.
  - This conservative rule always errs toward "doesn't fit". That direction is the safe one for anti-goal #1, and the panel says so.
- **Search:** A* on 8-connected cells, smoothed by line-of-sight.
  - **Length:** the length of the smoothed path.
  - **Narrowest:** 2 × the minimum distance along the path, with the two nearest solids named.
- **No path:** "Doesn't fit". The blocking spot is the cell where the reachable region from the start comes closest to the end, marked with a red pin.
- **UI:** a "Routes" panel section. It has "New route" (click start, click end), the list of saved routes with live ✓ / ✗ and narrowest values, and "Play" and "Delete" per route.
- **Schema:** `routes: { id; name; from: {x,z}; to: {x,z} }[]` in `Layout`.
- **Performance:**
  - A full grid is about 360 × 470 cells for the flat, or about 2–3 M cells for the full floor.
  - The full-floor grid is built and searched in a Web Worker so dragging stays at 60 fps.
  - Results are cached per (layout revision, body).

### Looks (`src/render/mood.ts`)
- **Mood:** `day | evening`, stored in `localStorage` key `planner.mood`, separate from the layout. It defaults to day.
- **Day:**
  - Sun with soft shadows: PCF soft with a larger kernel; VSM where WebGPU supports it.
  - A sky-gradient dome outside the windows.
  - Hemisphere fill, with AgX tone mapping.
  - Sun patches come for free from the shadowed sun.
- **Evening:**
  - The sun is replaced by a low dusk directional light.
  - One warm (2700 K) point light per room at the ceiling, with no shadows and at most 12 in all.
  - Emissive ceiling discs and any piece with `glow: true` (new optional `Piece` field, a lamp toggle in the form) emit light.
  - Exposure goes down, and a dusk sky dome is shown.
- **Shared polish:**
  - skirting boards (100 mm)
  - door frames and leaves
  - window frames with glass that has slight reflection
  - bevelled edges on box and rounded pieces
  - a material per piece (`material?: 'fabric' | 'wood' | 'metal' | 'plain'`, a procedural TSL roughness/grain at real scale)
  - dark wall section caps in Orbit (the cut-away look)
- **Panel:** the theme follows the mood (light glass by day, dark glass by evening) and no longer follows the site theme.

### Complete floor, local only (`src/context/`)
- **Geometry:** the shell lives in `_src/planner/reference/floor-context.ts`, in the existing git-ignored folder, so it is never committed.
- **Loading:** the app loads it with `import.meta.glob('../reference/floor-context.ts')` inside a branch guarded by `import.meta.env.VITE_FULL_FLOOR === '1'`.
- **Public build (`npm run build`):** runs without the flag, so the branch and the glob are dropped from the bundle. The budget script also fails the build if the output contains the marker string `FLOOR_CONTEXT_V1`, which only that file has.
- **Local use:** `npm run dev:full` (dev server) and `npm run build:full` (output to git-ignored `_src/planner/dist-full/`, viewable with `npm run preview:full`).
- **Content:**
  - outer walls of all 8 flats
  - partition walls and main doors from `reference/floor-plan.jpg`
  - corridor, lift lobby, 2 lifts and stairwell
  - plain floors and a single grey wall colour, with no rooms inside the other flats
- **Lift assumptions:** named constants, to be measured on site: lift door 900 wide × 2100 high, car 1300 × 2000 inside.
- **Calibration:** the same method as flat 8. The shell's corridor face must meet flat 8's main-door wall exactly.
- **Car start and lifts:**
  - The car may start in the lift lobby.
  - Moving day starts inside a lift car.
  - "Bring it home" is a preset route from the lift to the selected piece's spot.

### Schema
- **`Layout.version`:** goes from 1 to 2. The new fields are `routes`, and `front`, `glow` and `material` on pieces.
- **Migration:** v1 files load with empty routes and no fronts.
- **Repair:** per-field repair, as in v1.
- **Export:** writes v2.

### Performance
- **Lazy chunks:** `play/` and `context/` are lazy. The car and route code loads on the first click of Drive or Routes.
- **Budgets:**
  - the initial bundle stays ≤ 350 KB gzip
  - the play chunk ≤ 40 KB gzip
- **The render loop runs only while:** the car is moving or settling, a door or front is animating, or a route is playing. Otherwise it renders on demand, as now.
- **60 fps** while driving on integrated graphics, with the narrowest-gap rays limited to 4 per frame.

### Testing
- **Unit tests:**
  - car sweep: it can't pass through a 115 mm wall at top speed, it slides along walls, and a robot vacuum passes under a raised bed while a person can't
  - front zones collide
  - door leaf stop angle
  - grid rasterisation matches fit at cell resolution
  - EDT against brute force on small grids
  - route through a 700 mm gap: ✓ for a person (600), ✗ for a wheelchair at 750
  - v1 → v2 migration
  - the public build contains no `FLOOR_CONTEXT_V1`
- **Browser checks:**
  - drive with the mouse and with WASD
  - door open/blocked
  - route play
  - Day/Evening on WebGPU and `?webgl`
  - idle frames are zero after the car stops

## Assistant's calls (the owner can change any)
- The car is a stylised car (owner asked for a car) whose footprint is the body. The outline shows the true size.
- Mouse-follow, WASD and touch steering.
- Esc leaves Drive mode, and Orbit moves to right-drag while driving.
- Doors, fronts' "Open" state and the car are session state. Routes are saved with the layout.
- The conservative route rule (errs toward "doesn't fit").
- 25 mm grid.
- Moving day checks footprint and height only.
- Panel theme follows Day/Evening.
- Lift sizes are assumptions to measure.

## Builder-check calls (assistant's; the owner can change any)
1. **Doors and routes.**
   - A route's check treats doors as openable.
   - "Play" and "Bring it home" open each closed door on the path as the car reaches it, with the same animation.
   - If a leaf is blocked by furniture and can't reach the angle the body needs, the run stops there with a reason.
   - When the user drives by hand, a closed door still blocks the car.
2. **Grid vs live sweep.**
   - The exact live sweep is the ground truth.
   - The grid is allowed only to be more conservative. A test drives the car along every route the grid says fits and asserts that the car makes it.
   - "Doesn't fit" routes say "may fit if turned carefully — try driving it" when the live sweep would pass.
   - Two numbers are shown, labelled: route narrowest (grid) and car narrowest (live).
3. **Carry the selected piece.**
   - The carried piece is removed from the solids of both the grid and the sweep while it is carried.
   - It is carried at floor level, with its `elevation` ignored: band [0, h].
   - All body presets use the band [0, H].
4. **Moving day and "Bring it home" are local only.** They need the shell. In the public build they are hidden, and "Carry the selected piece" starts at the main door instead. Unit tests use a small synthetic shell fixture, never `reference/`.
5. **Fronts.**
   - **Shapes:** box, rounded and bed only (bed: drawers only).
   - **Which face:** the front is the local +z face. The Selected form shows a "front →" arrow on the piece while it is selected, and Turn rotates it.
   - **Hinged leaves:** equal width. 1 leaf hinges on the left. 2 leaves hinge on the outer edges. 3 or 4 leaves are pairs hinged outward. The zone is the union of the leaf discs.
   - **Open fronts:** an open front blocks the car; a closed one doesn't.
6. **Walk** keeps its own fixed eye-height collider. It does not use the body presets.
7. **`?webgl`** must work and look close to WebGPU; exact visual parity is not required. Soft shadows fall back to PCF soft.
8. **`sunAngle`** also sets the dusk light's direction in Evening.
9. **Budget.**
   - Mood switching and the materials are in the initial bundle.
   - Evening's extra lights and the sky domes load lazily if the initial bundle would pass 350 KB.
   - The play and context chunks are always lazy.

## Left to the builder
- Car styling, trail look, animation easing.
- Exact soft-shadow technique per backend.
- Procedural material parameters.
- Calibrating the context shell from `reference/floor-plan.jpg`.
