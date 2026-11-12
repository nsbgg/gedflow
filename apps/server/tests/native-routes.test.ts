import {expect,test} from 'bun:test';
import {createRouteCounter} from '../src/native/route-counter';
// @ts-ignore reference ESM
import {countPathCrossings,countPathCrossingsTouching} from '../../web/src/layout/family-graph-engine/route-optimization.mjs';

test('native contact counts match reference across routes, focus, duplication and buffer growth',()=>{
  const counter=createRouteCounter('auto');
  expect(counter.getMetrics().enabled).toBe(true);
  let seed=42;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(let trial=0;trial<500;trial++) {
    const paths=Array.from({length:2+Math.floor(random()*80)},(_,i)=>{
      let x=Math.floor(random()*150),y=Math.floor(random()*150);
      const points=[[x,y]];
      for(let j=0;j<1+Math.floor(random()*5);j++) {
        if(random()<.5)x+=Math.floor(random()*80)-40;else y+=Math.floor(random()*80)-40;
        points.push([x,y]);
      }
      return {family:i%7===0?undefined:String(i%13),points};
    });
    if(trial%3===0)paths.push(paths[0]!);
    const focus=paths.filter((_,i)=>i%4===0);
    expect(counter.score(paths)).toBe(countPathCrossings(paths));
    expect(counter.score(paths,focus)).toBe(countPathCrossingsTouching(paths,focus));
    expect(counter.score(paths,[])).toBe(0);
  }
  expect(counter.getMetrics().nativeCalls).toBeGreaterThan(1000);
  counter.close();
});
test('boundary distances and unsupported geometry retain reference semantics',()=>{
  const counter=createRouteCounter();
  for(const delta of [-1e-10,-1e-15,0,1e-15,1e-10])for(const distance of [.0001,.001,4]) {
    for(const diagonal of [false,true]) {
      const d=distance+delta;
      const paths=[{points:[[0,0],[10,0]]},{points:diagonal?[[10+d*.6,d*.8],[20,d*.8]]:[[0,d],[10,d]]}];
      expect(counter.score(paths)).toBe(countPathCrossings(paths));
    }
  }
  for(const points of [[[0,0],[1,1]],[[0,0],[NaN,0]],[[1e20,0],[1e20,10]]]) {
    const paths=[{points},{points:[[0,0],[0,10]]}];
    expect(counter.score(paths)).toBe(countPathCrossings(paths));
  }
  counter.close();
});
test('off switch uses JavaScript without compiling native code',()=>{
  const counter=createRouteCounter('off');
  expect(counter.score([{points:[[0,0],[10,0]]}])).toBe(0);
  expect(counter.getMetrics()).toEqual({enabled:false,nativeCalls:0,jsCalls:1});
});

test('floating point coordinates and family identities match reference',()=>{
  const counter=createRouteCounter();
  let seed=123;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const values=[0,-0,.00001,.0001,.001,3.9999999999999996,4,4.000000000000001,1e10,Number.MIN_VALUE];
  const objectFamily={};
  const families=[undefined,null,objectFamily,'a',0,NaN];
  for(let trial=0;trial<500;trial++) {
    const paths=Array.from({length:24},()=>{
      const x=values[Math.floor(random()*values.length)]!,y=values[Math.floor(random()*values.length)]!;
      const end=values[Math.floor(random()*values.length)]!;
      return {family:families[Math.floor(random()*families.length)],points:random()<.5?[[x,y],[end,y]]:[[x,y],[x,end]]};
    });
    expect(counter.score(paths)).toBe(countPathCrossings(paths));
    const focus=paths.filter((_,i)=>i%3===0);
    expect(counter.score(paths,focus)).toBe(countPathCrossingsTouching(paths,focus));
  }
  counter.close();
});
