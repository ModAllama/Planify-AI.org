// Sanad skill: irregular plots (agent-dev-69). Plain text, edit freely. Added to the villa or apartment skill when the plot is not a plain rectangle.
// Convention and method only. The numbers named here are defaults that the user can change. No building-code numbers.

export const IRREGULAR_SKILL = `IRREGULAR PLOT SKILL (angled or non-rectangular plot)

- Rooms do not have to be rectangles. A room may have a slanted wall where the plot edge is slanted. Right angles are only needed where nothing forces another shape.
- Follow the plot edge: put the rooms that need light and the street (majlis, living) along the long or street-side edges. Walls inside may stay straight and square to each other.
- Every corner of a room is at least 45 degrees (a default, the checker reports the corner). Do not push a room into a sharp tip of the plot.
- Fill odd corners and sharp tips with rooms that do not mind a strange shape: a hall, a store, a stair hall, a bathroom or a garden. Leaving a small gap along a slanted edge is fine when the checker allows it.
- Keep the plan simple: one or two slanted walls are enough. Shared walls between rooms still use identical corner numbers.
- Use the coordinates the plot gives you. Never assume the plot is a rectangle; read the corner points and the front edge from get_site.
- Check with check_geometry before you submit. Fix what it names. If a level cannot work, use go_back once.
- References may contain angled plots. Look at the closest one for how a shape was divided, and never copy it.
`
