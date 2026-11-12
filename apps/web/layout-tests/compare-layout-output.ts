import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

// Compare complete benchmark outputs, not just crossing counts. Inputs remain
// local runtime artifacts so private family data is never a committed fixture.
const [beforeFile, afterFile] = process.argv.slice(2);
if (!beforeFile || !afterFile) throw new Error('Usage: bun run apps/web/layout-tests/compare-layout-output.ts <before.json> <after.json>');
const before = JSON.parse(readFileSync(beforeFile, 'utf8'));
const after = JSON.parse(readFileSync(afterFile, 'utf8'));
if (!before.layout || !after.layout) throw new Error('Both files must contain a benchmark layout');
if (!isDeepStrictEqual(before.layout, after.layout)) {
  throw new Error('Layout changed: node coordinates, paths, highlights and metadata must match exactly');
}
console.log(JSON.stringify({
  identical: true,
  nodes: before.layout.nodes.length,
  paths: before.layout.paths.length,
  beforeSeconds: before.metrics?.seconds,
  afterSeconds: after.metrics?.seconds,
  speedup: before.metrics?.seconds > 0 && after.metrics?.seconds > 0
    ? before.metrics.seconds / after.metrics.seconds : undefined,
}));
