// The browser never imports this module. Unsupported native runtimes use the
// same JavaScript scorer; only contact counts cross the native boundary.
import { cc, ptr } from 'bun:ffi';
import { fileURLToPath } from 'node:url';
// @ts-ignore vendored ESM reference implementation
import { countPathCrossings, countPathCrossingsTouching } from '../../../web/src/layout/family-graph-engine/route-optimization.mjs';

type Path = { family?: unknown; points: number[][] };
const STRIDE = 18;
const compile=()=>cc({source:fileURLToPath(new URL('./route-crossings.c',import.meta.url)),
  symbols:{count_routes:{args:['ptr','i32','ptr'],returns:'i32'}}});
export function createRouteCounter(mode = process.env.GEDFLOW_LAYOUT_NATIVE ?? 'auto') {
  let library: ReturnType<typeof compile> | undefined;
  let reason: string | undefined;
  let nativeCalls=0, jsCalls=0;
  let capacity=0, segments=new Float64Array(0), work=new Int32Array(0);
  if(mode !== 'off') {
    try {
      library=compile();
    } catch(error) { reason=error instanceof Error?error.message:String(error); }
  }
  const native = (paths: Path[], focus?: Path[] | null): number | undefined => {
    if(!library) return undefined;
    const unique=[...new Set(paths)], families=new Map<unknown,number>(), focused=focus?new Set(focus):null;
    let n=0;
    for(const path of unique)n+=Math.max(0,path.points.length-1);
    if(n>32768)return undefined;
    if(!n)return 0;
    if(n>capacity) { capacity=Math.max(n,capacity*2,256);segments=new Float64Array(capacity*STRIDE);work=new Int32Array(capacity*2); }
    let offset=0;
    for(let pathIndex=0;pathIndex<unique.length;pathIndex++) {
      const path=unique[pathIndex]!;
      if(typeof path.family==='number' && Number.isNaN(path.family))return undefined;
      if(path.family!==undefined && !families.has(path.family))families.set(path.family,families.size);
      const family=path.family===undefined?-1:families.get(path.family)!;
      for(let j=1;j<path.points.length;j++) {
        const p=path.points[j-1]!,q=path.points[j]!;
        if(![p[0],p[1],q[0],q[1]].every(v=>Number.isFinite(v)&&Math.abs(v!)<=1e12) || (p[0]!==q[0]&&p[1]!==q[1]))return undefined;
        const minX=Math.min(p[0]!,q[0]!),maxX=Math.max(p[0]!,q[0]!),minY=Math.min(p[1]!,q[1]!),maxY=Math.max(p[1]!,q[1]!);
        segments[offset++]=p[0]!;segments[offset++]=p[1]!;
        segments[offset++]=minX;segments[offset++]=maxX;segments[offset++]=minY;segments[offset++]=maxY;
        segments[offset++]=Math.abs(p[1]!-q[1]!)<0.0001?1:0;segments[offset++]=pathIndex;segments[offset++]=family;
        segments[offset++]=!focused||focused.has(path)?1:0;
        segments[offset++]=minX-4-0.0001;segments[offset++]=minY-4-0.0001;
        segments[offset++]=maxX+(4+0.0001);segments[offset++]=minY-(4+0.0001);
        segments[offset++]=minX-0.0001;segments[offset++]=maxX+0.0001;segments[offset++]=minY-0.0001;segments[offset++]=maxY+0.0001;
      }
    }
    const count=library.symbols.count_routes(ptr(segments),n,ptr(work)) as number;
    return count<0?undefined:count;
  };
  const reference=(paths:Path[],focus?:Path[]|null):number=>focus?countPathCrossingsTouching(paths,focus):countPathCrossings(paths);
  const score=(paths:Path[],focus?:Path[]|null):number=>{
    const result=native(paths,focus);
    if(result===undefined){jsCalls++;return reference(paths,focus);}
    nativeCalls++;
    if(nativeCalls%4096===0) {
      const expected=reference(paths,focus);
      if(result!==expected) {
        reason='Native crossing verification failed';library?.close();library=undefined;
        jsCalls++;return expected;
      }
    }
    return result;
  };
  // Fail closed before exposing native counts to the deterministic search.
  const probe:Path[]=[{family:'a',points:[[0,0],[10,0]]},{family:'b',points:[[5,-10],[5,10]]},
    {points:[[0,4],[10,4]]},{family:'a',points:[[0,0],[10,0]]}];
  if(library && (native(probe)!==reference(probe) || native(probe,[probe[1]!])!==reference(probe,[probe[1]!]))) {
    reason='Native crossing self-test failed';library.close();library=undefined;
  }
  return {score,native,beginJob(){nativeCalls=0;jsCalls=0;},
    getMetrics:()=>({enabled:!!library,nativeCalls,jsCalls,...(reason?{fallbackReason:reason}:{})}),
    close(){library?.close();library=undefined;}};
}
