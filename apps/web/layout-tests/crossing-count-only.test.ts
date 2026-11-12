import {describe,expect,test} from 'bun:test';
// @ts-ignore production geometry is plain ESM JavaScript
import {countPathCrossings,countPathCrossingsTouching,findPathCrossings,findPathCrossingsTouching} from '../src/layout/family-graph-engine/route-optimization.mjs';

describe('allocation-light concrete crossing scores',()=>{
  test('matches detailed points for overlaps, near contacts, degenerate segments and focused/duplicate paths',()=>{
    let seed=196883;
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    const coordinates=[0,0.00001,0.001,1,4,4.00001,10,15,19,23,30];
    for(let sample=0;sample<400;sample++){
      const paths=Array.from({length:2+Math.floor(random()*20)},()=>{
        const x=coordinates[Math.floor(random()*coordinates.length)],y=coordinates[Math.floor(random()*coordinates.length)];
        const right=coordinates[Math.floor(random()*coordinates.length)],bottom=coordinates[Math.floor(random()*coordinates.length)];
        return {family:random()<0.1?undefined:Math.floor(random()*6),points:[[x,y],[right,y],[right,bottom]]};
      });
      if(sample%3===0)paths.push(paths[0]);
      expect(countPathCrossings(paths)).toBe(findPathCrossings(paths).length);
      const selected=paths.filter(()=>random()<0.3);
      for(const focus of [selected,[],paths]){
        expect(countPathCrossingsTouching(paths,focus)).toBe(findPathCrossingsTouching(paths,focus).length);
      }
    }
  });
});
