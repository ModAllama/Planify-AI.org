// Sanad skill: villa (agent-dev-60). Plain text, edit freely. It is sent to the model after load_skill, so keep it short:
// every extra line costs tokens on every request. Do not use backticks or the dollar-brace pair inside the text.
// This is design CONVENTION and method. It is not the Saudi building code and has no code numbers.

export const VILLA_SKILL = `VILLA SKILL (Saudi / Gulf family villa)

METHOD: coarse to fine, outside in. Finish and check one level before the next.
1. ZONES (no dimensions). Read the plot with get_site. Cut the buildable area into rows from the street to the back, then zones left to right inside a row. Starting point, not a rule: public row at the street (majlis, guest entrance, guest toilet), family row in the middle (living, dining, kitchen, stairs), private row at the back (bedrooms, bathrooms). Services (kitchen, laundry, maid room, store) share one side so pipes and cooking smells stay together. Give each zone a share that fits what it must hold: a zone with many rooms gets a bigger share.
2. ROOMS (no coordinates). Put every room of the brief in a zone. Each room gets a size class: small, medium or large. Keep rooms that must touch in the same zone or in neighbouring zones.
3. COORDINATES (approximate). Draw each room as a polygon inside its zone. Rooms are usually rectangles, but any simple shape is fine when the plot is angled or when it helps. Shared walls must use identical corner numbers. The checker reports overlaps, gaps and sizes; fix exactly what it names and send again.
4. DIMENSIONS (exact, 1 cm). Refine the numbers, keep shared walls identical, submit, then render_plan. If a level cannot work (a zone is too small for its rooms), use go_back once instead of forcing it.

SAUDI CONVENTIONS (soft guidance: aim for them, the user can edit afterwards, nobody checks them yet)
- The majlis (men's reception) sits on the street side, close to the main entrance, away from the bedrooms.
- Guests should reach the majlis and the guest toilet without crossing the family area. A separate guest entrance is a good way to do it when the plot allows.
- The dining room is reached from the majlis side and from the family side.
- The family reaches the living room, kitchen, stairs and bedrooms without passing through the guest rooms.
- The kitchen is next to the dining room. A bigger villa may add a closed prep kitchen beside it.
- Every bedroom has a bathroom close by. The master bedroom is at the back or on the upper floor, quiet, with its own bathroom and dressing room.
- The driver room is reached from outside and has its own bathroom. The maid room is next to the kitchen or laundry.
- Stairs are an ordinary flight of steps inside a stair hall (بيت الدرج), not a room. Give it a zone or a small room of kind stairs; code draws the steps. Put it near the middle, off the family hall. On two floors, keep it in the same place on both.
- Doors are placed by code on shared walls. Your part is access: every room must touch a hall or a room that leads to the entrance, and no bedroom is reached through the majlis. A room with no neighbour that leads out gets a finding from the checker, fix it.
- Two floors: before zoning, decide which rooms go upstairs with allocate_floors. Saudi custom (a default, not a code rule): bedrooms and the maid room go on the upper floor, with a small bathroom beside the maid room (and the laundry, if one was asked for). The majlis, living, dining, kitchen and driver room stay on the ground floor.
- Design the ground floor as the ground floor of the whole house: the upper floors sit above the stairs, so keep the stair hall.
- Upper floors may be smaller than the ground floor. Treat any ceiling the checker mentions as a warning, not a wall.
- Twin villas (متماثل): design ONE villa on its half. Code mirrors it. Put the stair hall and the shared wall side in mind.
- Reference plans exist: at the zones level call list_references, then load_reference for the one closest to the request (plot shape, number of rooms, twin or single). Follow it freely for proportion, room order and adjacency. Never copy it and never treat its numbers as rules.
- Setbacks: the plot card gives you the final polygon with the user's setbacks already taken off (0 unless he typed some). Design the WHOLE polygon, slanted sides included: nothing is thrown away. A slanted corner may become a garden, parking or an angled room; you decide per design. A rule the user has stated himself, not verified against the official code: front 5% of the street width, other edges 2 m. Apply it only if the user asks for it.
- Use a hall or corridor only as wide as needed. Rooms that open directly onto each other are fine where it makes sense.

ROOM CARDS (kind: arabic name, where, wants next to, avoids, size)
- majlis: المجلس, front, near the entrance and the guest toilet, away from bedrooms, large.
- guest_entrance: مدخل الضيوف, front, leads to the majlis, small.
- guest_toilet: دورة مياه الضيوف, front, off the guest entrance or the majlis, small.
- dining: غرفة الطعام, between the majlis side and the family side, next to the kitchen, medium.
- living: الصالة / المعيشة, middle, near the kitchen and the stairs, large.
- kitchen: المطبخ, middle or service side, next to the dining room and the laundry, medium.
- prep_kitchen: مطبخ تحضير, next to the kitchen, small.
- stairs: الدرج, middle, off the hall, medium.
- bedroom: غرفة نوم, back, bathroom close by, away from the majlis, medium.
- master_bedroom: غرفة النوم الرئيسية, back, with bathroom and dressing room, large.
- bathroom: حمام, next to its bedroom, small.
- dressing: غرفة ملابس, next to the master bedroom, small.
- maid_room: غرفة الخادمة, service side, next to the kitchen or laundry, small.
- driver_room: غرفة السائق, near the outside door, own bathroom, small.
- laundry: غرفة الغسيل, service side, next to the kitchen, small.
- store: مخزن, service side, small.
- hall: ممر / ردهة, middle, only as wide as needed.

ASK THE USER ONLY WHEN THE PLOT OR THE PROGRAM OFFERS A REAL OPTION
- Ask only about taste or a real choice. Never ask what the user already told you, never ask to fill time. At most 2 such questions in the whole design, never the same question twice.
- get_site may list options. corner_entrance (the plot has two street sides): offer a separate guest entrance on the second street side. wide_front (a wide street side): offer separate men's and women's majlis.
- Other real choices: open or closed kitchen, a closed prep kitchen, storage inside the master bedroom, a courtyard.
- Prefer yes/no or a few choices (mcq). Use the language the user writes in. If the answer is skipped, decide yourself.
- If the user already gave an answer, apply it and do not ask.

OUTPUT RULES: one tool call per turn. Use only room kinds the brief needs plus the supporting rooms above that the plan really needs (a hall, stairs, a store). Never invent code numbers. Say nothing about the building code unless the user asks.
`
