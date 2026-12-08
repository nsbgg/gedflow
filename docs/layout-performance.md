# Ancestor-first backend layout

Positioning and worker fallback decisions follow commit `0b14482`. The current
relationship-role adapter and path-design metadata remain available for the
extended relationship editor. Cache engine `family-layout-0b14482-v2` separates
these results from layouts calculated before the restoration. Use Force layout
refresh to replace an already displayed or shared account layout.

The backend builds the selected person's direct ancestor graph first, including
the partner closure needed to keep complete partner units together. It uses
that result as branch-order anchors while inserting the rest of the graph.
Coordinates can expand; absolute positions are not frozen. Whole sibling and
partner blocks remain the normal units of placement.

For detailed graphs with at least 300 people and a smaller ancestor core of at
most 250 people, the backend tries this candidate before the original search.
The candidate uses deterministic greedy improvement, four passes of ancestor
side polishing and the existing final lane optimizer. It does not run the
legacy 90,000-proposal annealing search. The legacy algorithm's own budgets
are unchanged.

## Quality gate and cold imports

- Independently recount actual orthogonal path crossings before accepting a
  candidate. Verify all people, parent-child links and partnership links, finite
  orthogonal paths, and non-overlapping cards.
- For the same displayed graph and settings, the client sends `max_crossings`
  with the existing layout's crossing count. A candidate may only replace that
  graph at or below this limit. The limit is a quality constraint, not a cache
  hit: the backend recalculates ancestor positions, the complete graph and paths.
- Without a reference, a zero-crossing candidate is safe to accept immediately.
  Otherwise compute the legacy layout too, compare crossing count first and
  path length second, and return the better valid result. This first comparison
  can take several minutes for large files. Sub-minute refresh timings therefore
  do not promise sub-minute first imports without a reference.
- If neither calculation meets the supplied limit, return an error and retain
  the existing displayed graph. Limits never leak between different roots,
  generation settings, modes or graph topologies.

Existing cache entries remain useful as valid starting quality references.
Force layout refresh bypasses cached positioning. All graph calculations run
on backend workers; the browser only supplies the current quality bound and
renders the result.

Layout calculations have no fixed response deadline. Large detailed graphs can
take more than two minutes. While a job runs or waits in the worker queue, the
server sends WebSocket ping frames every 25 seconds to keep proxies connected.
A missing pong releases the connection and cancels work with no remaining
subscribers. Idle connections and incomplete uploads still have deadlines;
worker and connection limits still bound concurrent work. The browser cancels
superseded requests explicitly rather than timing out an active calculation.

## Native contact counting

`apps/server/src/native/route-crossings.c` is compiled once per worker by Bun's
bundled C compiler (`bun:ffi` `cc`). It takes only pointer and integer arguments,
sorts compact binary64 segment buffers with reusable scratch storage and counts
the same crossings, overlaps and near contacts as the JavaScript reference.
No floating-point return ABI, fast math, external compiler or CUDA toolkit is
needed. GPU abstract scoring remains available independently.

Unsupported coordinates/geometry, unavailable compilation or uncertain distance
boundaries use the JavaScript reference. Self-tests run before native use;
periodic reference checks disable a failing native implementation. Native
storage is bounded to 32,768 segments per call. Larger calls use JavaScript.
Only the fixed source supplied with the application is compiled.

Secondary route scores are skipped when the crossing count already proves a
proposal cannot be accepted. Same-family contact scoring runs on independent
family lists. These changes preserve the original search's decisions.

## Configuration and rollback

Set the backend environment and restart:

| Variable | Default | Meaning |
| --- | --- | --- |
| `GEDFLOW_LAYOUT_STRATEGY` | ancestor-first | `legacy` disables the staged candidate |
| `GEDFLOW_LAYOUT_NATIVE` | auto | `off` disables native contact counting |
| `GEDFLOW_LAYOUT_GPU` | auto | GPU policy described in [gpu.md](./gpu.md) |

Workers and their native/GPU contexts are reused. Independent requests can run
concurrently; one search remains sequential where proposal dependencies require
it. Concurrent work, CPU power limits and thermal throttling affect latency.

## Verification

From the repository root:

```powershell
bun test --timeout 180000 apps/server/tests apps/web/layout-tests
bunx tsc -p apps/server/tsconfig.json --noEmit --skipLibCheck
bunx tsc -p apps/web/tsconfig.json --noEmit --skipLibCheck
```

For a real original-byte API upload against a known baseline:

```powershell
$env:GEDFLOW_BENCHMARK_QUALITY='1'
bun run apps/web/layout-tests/benchmark-layout-api.ts '<input.ged>' '<result.json>' '<baseline.json>'
```

Quality mode explicitly permits changed coordinates while requiring no higher
crossing count, identical person/relationship coverage and no overlapping cards.
Without that environment variable the benchmark retains strict output equality.
Confirm changed layouts through Firefox MCP using Force layout refresh and
compare the full API result with the Firefox response.
