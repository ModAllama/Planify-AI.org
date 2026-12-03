// Fixtures for the offline harness (agent-dev-71): plots and briefs. Add a case by adding a row.
import type { Pt } from '../geometry-check'
import { buildablePolygon } from '../plot'

export type Plot = { id: string; buildable: Pt[]; frontEdge: number; streetEdges?: number[]; note?: string }
const rect = (w: number, d: number): Pt[] => [[0, 0], [w, 0], [w, d], [0, d]]
export const PLOTS: Plot[] = [
  { id: 'rect-15x25', buildable: rect(15, 25), frontEdge: 0 },
  { id: 'rect-20x25', buildable: rect(20, 25), frontEdge: 0 },
  { id: 'wide-30x20', buildable: rect(30, 20), frontEdge: 0 },
  { id: 'east-front-22x16', buildable: rect(22, 16), frontEdge: 1 },
  // corner plot: two streets (edge 0 is the main one), agent-dev-76
  { id: 'corner-20x20', buildable: rect(20, 20), frontEdge: 0, streetEdges: [0, 1], note: 'corner plot with two streets' },
  // L-shaped plot: concave, nothing may be thrown away
  { id: 'ell-22x25', buildable: [[0, 0], [22, 0], [22, 12], [11, 12], [11, 25], [0, 25]], frontEdge: 0, note: 'concave plot' },
  // slanted plot after per-edge setbacks of 3 m (front) and 1.5 m (the rest), through the real buildablePolygon (agent-dev-72)
  { id: 'slant-setbacks', buildable: buildablePolygon({ points: [[0, 0], [24, 0], [18, 28], [0, 28]], streetEdges: [0], streetWidth: 20, setbacks: [3, 1.5, 1.5, 1.5] }) ?? rect(18, 22), frontEdge: 0, note: 'slanted plot with setbacks' },
  // the Dec 3 4:49pm screenshot (project test_3): a trapezoid whose slanted side is edge 0 = the front edge; used to end with 'After fitting: rooms overlap'
  { id: 'trapezoid-slant-front', buildable: [[0, 0], [20, 4.2], [20, 17.2], [0, 17.2]], frontEdge: 0, note: 'slanted front edge' },
  // agent-dev-82: the 8:40pm screenshot (Project #8) and other turned plots. Rotated by code, corners rounded to 1 cm.
  // recorded from his screenshots (approximate corners, read off the picture): the test_3 plot with a slanted top and a slightly slanted right side
  { id: 'rec-test3-skewed', buildable: [[0, 0], [21, 3.6], [20.3, 22.4], [0, 21.8]], frontEdge: 0, note: 'recorded: test_3, 5:39pm' },
  { id: 'diamond-45', buildable: [[0, 0], [14.14, 14.14], [0, 28.28], [-14.14, 14.14]], frontEdge: 3, note: 'square turned 45 degrees, entrance west' },
  { id: 'rect-rot-30', buildable: [[0, 0], [17.32, 10], [10.32, 22.12], [-7, 12.12]], frontEdge: 0, note: '20x14 turned 30 degrees' },
  { id: 'rect-rot-15', buildable: [[0, 0], [19.32, 5.18], [15.7, 18.7], [-3.62, 13.53]], frontEdge: 2, note: '20x14 turned 15 degrees' },
  { id: 'angled-20x25', buildable: [[0, 0], [20, 0], [16, 25], [0, 22]], frontEdge: 0 },
  // agent-dev-95: Project #9 (Dec 3, 10:14pm screenshots): square plot, entrance north (edge 2). The round-limit
  // fallback drew a 166 m2 kitchen and a 91 m2 guest toilet on the ground floor and left two first-floor voids.
  { id: 'rec-project9-20x20', buildable: rect(20, 20), frontEdge: 2, note: 'recorded: Project #9, Dec 3 10:14pm' },
  // agent-dev-88: the two sweep seed-5 plots that ended self-crossed after fitting before the weld/simplify fixes
  { id: 'sweep-rect-13x21-r83', buildable: [[0, 0], [1.58, 12.9], [-19.26, 15.46], [-20.84, 2.56]], frontEdge: 3, note: 'sweep seed 5, 13x21 turned 83 degrees' },
  { id: 'sweep-trap-16x18-r89', buildable: [[0, 0], [-2.42, 16.04], [-17.72, 16.31], [-13.5, 0.24]], frontEdge: 0, note: 'sweep seed 5, 16x18 turned 89 degrees' },
]
export type Brief = { id: string; answers: Record<string, string> }
export const BRIEFS: Brief[] = [
  { id: 'villa-3br', answers: { type: 'villa', floors: '1', bedrooms: '3', bathrooms: '3', majlis: 'yes', maid: 'no', driver: 'no' } },
  { id: 'villa-2floors-ground', answers: { type: 'villa', floors: '2', bedrooms: '3', bathrooms: '2', majlis: 'yes', maid: 'no', driver: 'no' } },
  { id: 'villa-nomajlis-maid', answers: { type: 'villa', floors: '1', bedrooms: '4', bathrooms: '3', majlis: 'no', maid: 'yes', driver: 'no' } },
  // vague brief: only the type, everything else left to the defaults (agent-dev-76)
  // the brief of the screenshots from Dec 3 (test_3, Project #8): 5 bedrooms, 3 bathrooms, 2 floors, majlis, maid room, driver room (agent-dev-83)
  { id: 'villa-5br-maid-driver', answers: { type: 'villa', floors: '2', bedrooms: '5', bathrooms: '3', majlis: 'yes', maid: 'yes', driver: 'yes' } },
  { id: 'vague-villa', answers: { type: 'villa' } },
  { id: 'apartment-2br', answers: { type: 'apartment', floors: '1', bedrooms: '2', bathrooms: '2', majlis: 'no', maid: 'no', driver: 'no' } },
]
/** which plot goes with which brief: all of them, except the apartment only runs on the two small plots */
export const pairs = (): { plot: Plot; brief: Brief }[] =>
  PLOTS.flatMap((plot) => BRIEFS.filter((b) => b.answers.type !== 'apartment' || plot.id.startsWith('rect-15') || plot.id.startsWith('east')).map((brief) => ({ plot, brief })))
