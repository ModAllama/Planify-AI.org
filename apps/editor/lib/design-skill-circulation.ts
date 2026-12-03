// Sanad skill: circulation (agent-dev-93). One technique: halls and movement inside the house. Plain text, edit freely.
// Design CONVENTION, not the building code; the user can override anything. No backticks or ${.

export const CIRCULATION_SKILL = `CIRCULATION SKILL (halls and movement)

THE RULE OF THUMB: every room is reached from a hall or a living room, and no room is reached ONLY through another room. Halls stay as small as the doors allow.

- One spine: a hall from the entrance area to the family zone, with the rooms hanging off it. Long branches waste area.
- The family living room can BE the hall for the family side: bedroom doors open onto it and no corridor is needed there.
- Keep the guest path and the family path separate: the guest path ends at the majlis, guest toilet and dining; the family path reaches everything else (the guest-flow skill has the details).
- A corridor is a last resort for bedrooms that cannot open onto the living room; keep it short and put a window or a door at its end when possible.
- On the upper floor the stair lands in a small landing hall; the upper rooms open from it (the upper-floor skill has the layout).
- A door needs a shared wall of at least 1.2 m (a default, not code): when two rooms should connect, give them a full wall segment, not a corner touch.
- Check at the end: from the entrance, walk every path in your head. If any room needs passing through another private room, move a door or swap two rooms. The audit walks the same paths and reports any room with no way in.
`
