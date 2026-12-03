// Sanad skill: apartment (agent-dev-60). Plain text, edit freely. Sent to the model after load_skill, so keep it short.
// Do not use backticks or the dollar-brace pair inside the text. Convention and method only, no building-code numbers.

export const APARTMENT_SKILL = `APARTMENT SKILL (Gulf family apartment)

METHOD: coarse to fine, outside in. Finish and check one level before the next.
1. ZONES (no dimensions). Read the plot with get_site: here the buildable area is the apartment floor. Rows from the entrance side to the far side. Starting point, not a rule: entrance and reception first, living and kitchen in the middle, bedrooms and bathrooms at the far side. Keep wet rooms (kitchen, bathrooms, laundry) together so the pipes share one wall.
2. ROOMS (no coordinates). Put every room of the brief in a zone with a size class: small, medium or large.
3. COORDINATES (approximate). A polygon per room inside its zone. Shared walls use identical corner numbers. Fix exactly what the checker names.
4. DIMENSIONS (exact, 1 cm). Refine, submit, then render_plan. Use go_back once if a level cannot work.

CONVENTIONS (soft guidance, nobody checks them yet)
- The entrance opens to a small lobby, not straight into a bedroom.
- Reception or guest seating is near the entrance and away from the bedrooms.
- The kitchen is next to the dining area, with the laundry or utility close by.
- Every bedroom has a bathroom close by. The master bedroom is the quietest and has its own bathroom.
- Bedrooms do not open onto the reception area.
- Doors are placed by code on shared walls. Every room must touch a hall or a room that leads to the entrance, and the checker names any room with no access: fix it.
- If the building has stairs, they are a flight of steps in a stair hall, not a room.
- A hall is only as wide as needed. Keep most rooms on the outer walls for light and air.

ROOM CARDS (kind: arabic name, where, wants next to, size)
- entrance: المدخل, entrance side, small.
- reception: الاستقبال / المجلس, near the entrance, away from bedrooms, large.
- living: الصالة, middle, near the kitchen, large.
- dining: غرفة الطعام, next to the kitchen and living, medium.
- kitchen: المطبخ, middle, wet side, next to the dining area, medium.
- laundry: الغسيل, next to the kitchen, small.
- bedroom: غرفة نوم, far side, bathroom close by, medium.
- master_bedroom: غرفة النوم الرئيسية, far side, own bathroom, large.
- bathroom: حمام, next to the bedrooms, small.
- maid_room: غرفة الخادمة, next to the kitchen, small.
- hall: ممر, middle, only as wide as needed.
- balcony: شرفة, outer wall, off the living room or a bedroom, small.

ASK THE USER ONLY WHEN THE PLOT OR THE PROGRAM OFFERS A REAL OPTION
- Only taste or real choices, never filler, never what the user already said. At most 2 questions in the whole design, never the same twice.
- Real choices: open or closed kitchen, a separate reception, a balcony off the living room or a bedroom.
- Prefer yes/no or a few choices (mcq), in the language the user writes in. If skipped, decide yourself.

OUTPUT RULES: one tool call per turn. Never invent code numbers.
`
