Offline harness (agent-dev-71). No browser, no network.

Run (from apps/editor/lib, PowerShell or bash, needs node and typescript):
  npx tsc --ignoreConfig --outDir ../../../.harness-out --rootDir . --module commonjs --target es2020 --skipLibCheck --strict harness/run.ts
  node ../../../.harness-out/harness/run.js            (prints the table)
  node ../../../.harness-out/harness/run.js --write    (saves harness/baseline.json into the OUT folder)
  node ../../../.harness-out/harness/run.js --check    (regression gate, exit 1 on failure)
Copy baseline.json next to the compiled run.js to compare. node_modules (zod) must be reachable: set NODE_PATH to the repo node_modules.

Regression gate (--check, agent-dev-83). The build fails when any of these is true:
  1. a case scores more than 2 points below its baseline row
  2. a case scores 40 or below (invalid plan or failed fit)
  3. the good model's first-try rate drops more than 5 points below baseline
First-try rate: the share of runs that end valid with zero code fallbacks (degraded === 0,
score > 40). It measures how often the model alone is enough; a low rate is expected because
the fake good model is intentionally imperfect. --write stores the gate baseline (including
_firstTry good) only on full runs, never on partial --plot runs.

Randomized sweep (--sweep, agent-dev-85). Fixed cases only catch failures we already know, so the sweep generates
random plots (rotated rectangles, trapezoids, skewed quads, random street edge) and runs them against the three
main briefs with the good and garbage models:
  node ../../../.harness-out/harness/run.js --sweep=12          (12 plots, default seed 1)
  node ../../../.harness-out/harness/run.js --sweep=20 --seed=7 (reproducible: same seed, same plots)
It prints the worst 10 runs and exits 1 when any run is invalid (score 40 or less). A failing sweep plot belongs
in cases.ts as a recorded case, like the Dec 3 screenshots. The sweep has no baseline and is not part of --check.

Cases are in harness/cases.ts, fake models in harness/models.ts, weights and size ranges (all defaults) in harness/score.ts.
