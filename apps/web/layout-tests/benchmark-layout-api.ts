import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import type { LayoutOptions, LayoutTreeDto } from '../src/layout/layout-protocol';
// @ts-ignore - the production geometry checker is vendored plain ESM JavaScript.
import { findPathCrossings } from '../src/layout/family-graph-engine/route-optimization.mjs';

// Sends the original bytes to the real backend. No browser, layout cache,
// client-side GEDCOM parser or client-side positioning solver is involved.
const [file, output, referenceFile, rootId = '', url = 'ws://localhost:3000/layout'] = process.argv.slice(2);
if (!file) throw new Error('Usage: bun run apps/web/layout-tests/benchmark-layout-api.ts <file.ged> [output.json] [firefox-result.json] [rootId] [wsUrl]');
const reference = referenceFile ? JSON.parse(readFileSync(referenceFile, 'utf8')) : undefined;
const qualityMode=process.env.GEDFLOW_BENCHMARK_QUALITY==='1';
const options: LayoutOptions = {...(reference?.options ?? {
  main_id: rootId, show_all_people: true, layout_mode: 'detailed',
  ancestry_depth: 30, progeny_depth: 30, node_separation: 212,
  level_separation: 76, fallback_to_fast: false,
}),...(qualityMode&&reference?{max_crossings:reference.result.tree.debug_crossings.length}:{})};
const bytes = readFileSync(file);
const requestId = crypto.randomUUID();
const start = performance.now();
let compute: Record<string, unknown> | undefined;
const result = await new Promise<{ data: unknown[]; tree: LayoutTreeDto }>((resolve, reject) => {
  const socket = new WebSocket(url);
  let assembly: { data: unknown[]; tree: LayoutTreeDto } | undefined;
  let counts: { data: number; nodes: number; links: number } | undefined;
  let settled = false;
  const timer = setTimeout(() => finish(new Error('Backend layout timed out after 15 minutes')), 15 * 60_000);
  function finish(error?: Error) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    socket.close();
    if (error) reject(error);
    else resolve(assembly!);
  }
  socket.onopen = () => {
    socket.send(JSON.stringify({ type: 'gedcom', requestId, options }));
    socket.send(bytes);
  };
  socket.onmessage = event => {
    try {
      const message = JSON.parse(String(event.data));
      if (message.requestId !== requestId) throw new Error('Unexpected response request ID');
      if (message.type === 'error') throw new Error(message.message);
      if (message.type === 'progress') console.error(message.stage);
      if (message.type === 'result-start') {
        counts = message.counts;
        assembly = { data: [], tree: { ...message.tree, nodes: [], links: [] } };
      } else if (message.type === 'result-chunk') {
        if (!assembly || !Array.isArray(message.items)) throw new Error('Invalid result chunk');
        const target = message.kind === 'data' ? assembly.data
          : message.kind === 'nodes' ? assembly.tree.nodes
          : message.kind === 'links' ? assembly.tree.links : undefined;
        if (!target || target.length !== message.offset) throw new Error('Result chunks are out of order');
        target.push(...message.items);
      } else if (message.type === 'complete') {
        compute = message.compute;
        if (!assembly || !counts || assembly.data.length !== counts.data
          || assembly.tree.nodes.length !== counts.nodes || assembly.tree.links.length !== counts.links) {
          throw new Error('Incomplete layout response');
        }
        finish();
      }
    } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
  };
  socket.onerror = () => finish(new Error('Could not connect to the layout backend'));
  socket.onclose = () => { if (!settled) finish(new Error('Backend closed before completing the layout')); };
});
const seconds = (performance.now() - start) / 1000;
const paths = result.tree.links.map(link => {
  const marker = `:${link.kind}:`;
  const familyEnd = link.id.lastIndexOf(marker);
  if (familyEnd < 0 || !Array.isArray(link.d)) throw new Error(`Unsupported routed link: ${link.id}`);
  return { family: link.id.slice(0, familyEnd), points: link.d };
});
const crossings = findPathCrossings(paths).length;
const reportedCrossings = result.tree.debug_crossings?.length;
const firefoxCrossings = reference?.result?.tree?.debug_crossings?.length;
const identicalToFirefox = reference ? isDeepStrictEqual(result.tree, reference.result.tree) : undefined;
const pathLength=result.tree.links.reduce((sum,link)=>sum+link.d.slice(1).reduce((length,p,i)=>
  length+Math.abs(p[0]-link.d[i]![0])+Math.abs(p[1]-link.d[i]![1]),0),0);
const overlaps=result.tree.nodes.flatMap((a,i)=>result.tree.nodes.slice(i+1).filter(b=>Math.abs(a.x-b.x)<164-.001&&Math.abs(a.y-b.y)<54-.001)).length;
const semantics=(tree:LayoutTreeDto)=>({people:tree.nodes.map(node=>node.personId).sort(),
  links:tree.links.map(link=>[link.id,link.kind,link.status,[...(link.person_ids??[])].sort()]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))});
const sameRelationships=reference?isDeepStrictEqual(semantics(result.tree),semantics(reference.result.tree)):undefined;
const metrics = { seconds, bytes: bytes.length, people: result.tree.nodes.length,
  paths: result.tree.links.length, crossings, reportedCrossings, firefoxCrossings, identicalToFirefox, sameRelationships,pathLength,overlaps,qualityMode,compute };
console.log(JSON.stringify(metrics));
if (output) writeFileSync(output, JSON.stringify({ metrics, options, result }));
if (crossings !== reportedCrossings) throw new Error('Recounted crossings differ from the backend debug count');
if(overlaps)throw new Error('Layout cards overlap');
if(reference&&qualityMode&&(crossings>firefoxCrossings||!sameRelationships))throw new Error('Layout quality or relationship coverage regressed');
if (reference && !qualityMode && (crossings !== firefoxCrossings || !identicalToFirefox)) {
  throw new Error('Backend layout differs from Firefox: inspect through Firefox MCP');
}
