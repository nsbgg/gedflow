import { readFileSync, writeFileSync } from 'node:fs';
import { optimizeBusLanes, routeScore } from '../src/layout/family-graph-engine/route-optimization.mjs';

const [file, output, tripleBudget = '0', crossingCeiling = 'Infinity', passes = '6'] = process.argv.slice(2);
const saved = JSON.parse(readFileSync(file, 'utf8'));
const layout = saved.layout || saved;
console.log('before', routeScore(layout.paths));
const start = performance.now();
console.log('after', optimizeBusLanes(layout.paths, layout.nodes, layout.boxH, Number(passes), Number(tripleBudget), Number(crossingCeiling)), 'seconds', (performance.now() - start) / 1000);
if (output) writeFileSync(output, JSON.stringify(layout));
