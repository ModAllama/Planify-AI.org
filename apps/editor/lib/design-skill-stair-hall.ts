// Sanad skill: stair-hall (agent-dev-93). One technique: where the stair goes and which shape fits. Plain text, edit freely.
// Design CONVENTION, not the building code; sizes are defaults, the user can override anything. No backticks or ${.

export const STAIR_HALL_SKILL = `STAIR HALL SKILL (placement and shape)

THE RULE OF THUMB: the stair belongs to the family circulation, near the middle of the house, and its shape follows the hall it gets.

- Place the stair hall next to the family living room or the hall, so the family reaches the upper floor without crossing the guest side. Guests do not need the stair.
- The stair hall is the SAME shape and place on every floor: the upper floor repeats it exactly (the code does this for you).
- Shape follows the hall (list_elements has the fit defaults, set_stair_layout makes the choice):
  a long narrow hall takes a straight flight along the longer side;
  a compact hall takes a U (two parallel flights around a landing);
  a square hall can take an L (two flights around a corner landing).
- A stair hall near 3 by 4 (defaults, not code) fits a U comfortably; stretch one side for a straight flight.
- The space under the lower flight is a free store; the user likes it used.
- If set_stair_layout says a shape does not fit, its error names the shapes that do fit, or the exact grow that makes one fit: use resize_room on the stair hall, or pick the fitting shape. Never leave a stair hall that fits no shape.
- The stair shape is a design choice, never a code rule; the user can change it after the plan is drawn.
`
