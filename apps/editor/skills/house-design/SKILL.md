---
name: house-design
description: Step-by-step method the Pascal assistant follows to design a villa layout (one or two floors). The model decides; tools check.
---

# House design skill / مهارة تصميم الفيلا

AR: دي الطريقة اللي المساعد بيمشي عليها خطوة خطوة: يفهم المطلوب، يحدد الغرف والمساحات، يحدد مين يلاصق مين، يحط الغرف واحدة واحدة، يراجع نفسه، ويصلّح. الموديل هو اللي بيقرر التصميم، والأدوات بتفحص وبتحسب بس. تقدر تعدّل أي قاعدة هنا من غير ما تغيّر كود.

EN: This is the playbook the design agent loads. The model makes every design decision. The tools only check, calculate and report. Edit this file to change the method. Numbers are working assumptions, not from a building code.

## Always

- One tool call per reply. Reply with ONE JSON object only: {"why":"max 15 words","action":"<tool>","args":{...}}. No text outside the JSON.
- Units are metres. x runs east, z runs south. Rooms are rectangles. The house must stay inside the allowed box shown in the state.
- Use the exact room names from the program. Name rooms in the user's language.
- If a tool rejects your action, read the reason and fix that one thing. Do not repeat the same call. A rejection can name the nearest free spot: use it, or choose another size or place, then continue.
- Your sources are read-only tools: load_skill (notes listed in NOTES AVAILABLE, for example saudi_building_code for the hard limits and spatial_planning for the architectural method) and search_reference_layouts (earlier example designs). They change nothing. At most 6 calls in the run. Loaded notes appear in your state under NOTES YOU LOADED. Read them and USE them: say in "why" which rule or example you follow.
- You talk to the user. Use ask_user when something essential is missing or when you are stuck (at most 3 times in a run, at most 3 short questions each time). The run pauses, the user answers, and you continue with the answer in your state. Never guess a fact that changes the design: ask. Do not ask about things you can decide with a sensible assumption.
- If a note says it has no verified values (for example saudi_building_code), never invent code numbers. Ask the user for the rule if it matters, or say it is an assumption in notes.
- Reference layouts are examples written as starting patterns, not approved designs. Adapt them to this lot: never copy coordinates that do not fit.
- Never claim a building-code number. Sizes below are typical working values, not code.

## Stage brief

Goal: know how many bedrooms and bathrooms, and which special rooms the user wants.
1. Read the request. If it says "villa" and gives a lot size, assume a family villa with a majlis.
2. ASK FIRST. If the request does not give the lot size, or the number of bedrooms and bathrooms, you must call ask_user before set_brief (the tool refuses set_brief until you did). In that one call, ask up to 3 short questions covering what is missing and the most important open points, for example: lot size, number of bedrooms and bathrooms, one floor or two, majlis for guests or a separate guest wing, maid or driver room. Write the questions in the user's language, one idea per question. If everything essential is in the request, do not ask: go to set_brief and say your assumptions in notes.
3. If the user asks for more than 2 floors, use floors 2 and say so in notes: only 1 or 2 floors are supported.
4. Call set_brief with floors (1 or 2: how many storeys the user asked for; 1 if not said), bedrooms, bathrooms (totals for the whole house), features (for example majlis, maid room, driver room) and notes (assumptions).

## Stage program

Goal: the room list with a target area for each room, inside the area budget.
0. YOUR SOURCES ARE ALREADY LOADED in NOTES (Saudi code note, spatial planning note, closest example layout). Use them when you write the program and say in the program which example you follow. If the saudi_building_code note has no values, ask the user (ask_user) only if a code rule is essential for this house, otherwise continue and say it is not code-checked.
1. Include a Hall or corridor (type hall), 1.2 to 1.5 m wide and long enough to touch most rooms. Without it the rooms cannot be reached.
2. Typical areas in m2 (assumptions): majlis 20-32, living 18-30, dining 12-20, kitchen 10-16, master bedroom 18-24, other bedroom 12-16, bathroom 4-7, laundry 4-6, store 4-6, entrance 6-10, hall 8-20.
3. Give the master bedroom its own bathroom. Give each other bedroom a bathroom next to it or one shared bathroom for two bedrooms.
4. Add a guest toilet near the majlis or entrance when there is a majlis.
5. Keep the total under the budget in the state. If a tool says it is over, shrink the biggest rooms first, then drop optional rooms.
6. Call set_program once with every room.

## Stage adjacency

Goal: say who must touch whom (adjacent) and who must stay apart. This is the bubble diagram that architects draw before any plan.
Rules of thumb (Gulf villa, from a study of Jeddah houses and general planning guides; treat as defaults):
- Entrance next to the majlis. Majlis (guests) apart from bedrooms, so family privacy is kept.
- Kitchen next to dining. Laundry or store next to the kitchen.
- Master bedroom next to its bathroom. Each bedroom next to a bathroom.
- Living next to dining.
- Hall touches: entrance, majlis, living, dining, kitchen and every bedroom.
Use the spatial_planning note for the pairs. Call set_adjacency with pairs. Use rule "adjacent" or "apart".

## Stage oneshot

You now draw the WHOLE floor at once, so you keep the full picture. First think it through (the program, the neighbour rules and the DESIGN SHEET are in your state), then call propose_layout ONCE with every room of the program as a rectangle {name, x, z, w, d}.

How to think (do this in your head before the call):
1. Zoning. Hall as a spine through the house. Public zone on one side of it (majlis nearest the entrance, then living, dining, kitchen with service rooms). Private zone on the other side (master bedroom with its bath, other bedrooms, baths between bedrooms).
2. Rows. Fit each zone into rows. Rooms in one row share the same z and the same depth, so the row has straight edges and no gaps. Row widths add up to the box width at most.
3. Sizes. Use the DESIGN SHEET sizes: each room's w x d should be close to its target m2. The rows' depths plus the hall depth must fit the box depth.
4. Coordinates. Work them out one row at a time: x of the next room = x + w of the previous one, so shared walls use identical numbers. Check the sums against the box before you answer.
5. Neighbours and access. Every room touches the hall or a public room. Rooms in the neighbour rules touch (adjacent) or do not (apart). Use the reference layout for the pattern, not its numbers.
6. Two floors: on the upper floor the stair must be exactly the ground floor stair box, and all rooms stay inside the ground outline.

The code then measures your drawing (geometry audit). It never moves a room. If it finds too many hard errors it refuses the drawing and you draw again. After two refusals you place room by room.

## Stage placement rooms

You may send up to 5 place_room calls in ONE reply as {"why":"...","actions":[{...},{...}]}. They run in order and stop at the first rejection. Place the hall first, then the rooms that attach to it.

Goal: place every room, one room per call (several calls per reply allowed), in a good order. Prefer relative placement: say which placed room it goes beside and on which side, and let the tool compute x and z.
Method (a hall in the middle, public rooms on one long side, private rooms on the other):
1. Place the Hall first as one long strip near the middle of the box, for example w = 12 to 16 and d = 1.5, at x=0 and a z that leaves room above and below.
2. Place the public rooms along the north side of the Hall, side by side (side "north" of the Hall for the first, then "east" of the previous one). Order: majlis, entrance, living, dining, kitchen, laundry or store.
3. Place the private rooms along the south side of the Hall: master bedroom, its bathroom, bedroom 2, bathroom, bedroom 3, and so on. Each bedroom sits beside its bathroom.
4. Choose w and d so that w times d is close to the room's target area. Use the full row depth for rooms in the same row so the row has straight edges and no gaps.
5. Read each tool result. It lists the rooms the new room touches and which wanted neighbours are satisfied. Fix problems while placing: use move_room, resize_room or remove_room.
6. Do not place a room that overlaps another or leaves the box. The tool will reject it.

## Stage review

Hard rules (finish is refused while any is broken): every room between 4 and 400 m2, no overlaps, unique names. A bathroom or store under 4 m2 must be enlarged (for example 2 x 2 m), not left. A good score does not override a hard rule.

If you are stuck (the same problem rejected again and again, or no way to fit a room), call ask_user with one short question: which room to shrink or drop, or whether a bigger lot or a second floor is possible.

Goal: repair only what the geometry audit lists (AUDIT NOW in your state), then finish. Do not redesign the floor. Hard errors (overlap, outside the box, area under 4 m2, missing room, moved stair) must go to zero. Soft issues (neighbour rule broken, area far from target, room without access) should be fixed when it is cheap: move_room or resize_room for that room, then geometry_audit. At most 2 repair rounds.
1. Call check_plan. It returns a score and a list of problems (rooms not touching the hall, detached rooms, wanted neighbours not touching, areas far from target, empty space between rooms).
2. Fix the listed problems with the smallest change: move or resize one room at a time. Then call check_plan again.
3. When the score is 80 or more, or after 2 repair rounds, call finish. The user sees the plan as a preview and decides whether to apply it.

## Two floors ground

The house has 2 floors. You design the GROUND floor now, the upper floor after it. Both floors are designed with the same steps, one after the other.
- Ground floor: the guest and day rooms (entrance, majlis, living, dining, kitchen, guest toilet, laundry or store), one hall, and exactly ONE room of type stair (name it "Stair", about 8 to 12 m2, for example 2.5 x 4). Put one bedroom with a bathroom here only if the user asked for it.
- The stair must touch the hall. Put it where the hall can reach it, not in a corner far from the entrance.
- Plan the bedrooms for the upper floor: do not put them all here.

## Two floors upper

You design the UPPER floor now. The ground floor is finished and shown in your state.
- Allowed box: the ground floor outline (in the state). Rooms must stay inside it.
- Program: the bedrooms and bathrooms left from the brief, a family living room if it fits, one hall, and the stair with the SAME name as the ground floor stair. Do not add a majlis, kitchen or dining room upstairs unless the user asked.
- The stair is fixed: place_room for the stair puts it exactly above the ground floor stair (any x, z, w, d you give are ignored). Place it first, then the hall touching it, then the other rooms around the hall.
- Every bedroom next to a bathroom and touching the hall, as on the ground floor.
- The upper floor should be about the same size as the ground floor outline so the walls line up. Leave a room out rather than go outside the outline.
