import {expect,test} from 'bun:test';
import {ancestorCore,calculateAncestorFirst,validAncestorLayout,preferAncestorLayout} from '../src/layout/ancestor-first';
import {countUnexpectedFamilyPathJunctions,findUnexpectedFamilyPathJunctions} from '../src/layout/family-graph-engine/route-optimization.mjs';

test('core follows direct parents and closes partner units without adding collateral children',()=>{
  const model={individuals:['root','parent','grandparent','partner','sibling','unrelated'].map(id=>({id,name:id,rank:null})),
    families:[{id:'a',spouses:['parent','partner'],children:['root','sibling'],status:'married' as const},
      {id:'b',spouses:['grandparent'],children:['parent'],status:'married' as const}]};
  const core=ancestorCore(model,'root');
  expect(core.individuals.map(p=>p.id)).toEqual(['root','parent','grandparent','partner']);
  expect(core.families[0]!.children).toEqual(['root']);
  expect(model.families[0]!.children).toEqual(['root','sibling']);
  const result=calculateAncestorFirst(model,48,'root',{annealAttempts:0});
  expect(result?.layout.nodes.map((n:any)=>n.id).sort()).toEqual(model.individuals.map(p=>p.id).sort());
  expect(result?.layout.crossings).toBe(0);
});
test('ancestor selection terminates on ancestry cycles and unknown roots',()=>{
  const model={individuals:['a','b'].map(id=>({id,name:id,rank:null})),families:[
    {id:'1',spouses:['a'],children:['b'],status:'partnership' as const},
    {id:'2',spouses:['b'],children:['a'],status:'partnership' as const}]};
  expect(ancestorCore(model,'a').individuals.length).toBe(2);
  expect(ancestorCore(model,'missing').individuals.length).toBe(0);
});
test('quality gate rejects missing people, relations, collisions and incorrect crossing counts',()=>{
  const model={individuals:['p','q','child','sibling'].map(id=>({id,name:id,rank:null})),
    families:[{id:'f',spouses:['p','q'],children:['child','sibling'],status:'married' as const}]};
  const result=calculateAncestorFirst(model,48,'child',{annealAttempts:0})!;
  expect(validAncestorLayout(model,result.layout)).toBe(true);
  const layout=()=>structuredClone(result.layout);
  const missingPerson=layout();missingPerson.nodes.pop();expect(validAncestorLayout(model,missingPerson)).toBe(false);
  const missingChild=layout();missingChild.paths=missingChild.paths.filter(p=>p.kind!=='child');expect(validAncestorLayout(model,missingChild)).toBe(false);
  const missingPartner=layout();missingPartner.paths=missingPartner.paths.filter(p=>p.kind!=='partner');expect(validAncestorLayout(model,missingPartner)).toBe(false);
  const collision=layout();collision.nodes[1].x=collision.nodes[0].x;collision.nodes[1].y=collision.nodes[0].y;expect(validAncestorLayout(model,collision)).toBe(false);
  const incorrectCount=layout();incorrectCount.crossings++;expect(validAncestorLayout(model,incorrectCount)).toBe(false);
});
test('quality selection prioritizes fewer crossings, then shorter paths',()=>{
  const layout=(crossings:number,length:number)=>({crossings,paths:[{points:[[0,0],[length,0]]}]});
  expect(preferAncestorLayout(layout(6,20),layout(15,10))).toBe(true);
  expect(preferAncestorLayout(layout(16,1),layout(15,10))).toBe(false);
  expect(preferAncestorLayout(layout(6,10),layout(6,20))).toBe(true);
  expect(preferAncestorLayout(layout(6,21),layout(6,20))).toBe(false);
});
test('family-local contact counts match full geometry including repeated paths',()=>{
  let seed=27;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(let trial=0;trial<300;trial++) {
    const paths=Array.from({length:40},(_,i)=>{
      const x=Math.floor(random()*100),y=Math.floor(random()*100),end=Math.floor(random()*100);
      return {family:i%11===0?undefined:String(i%9),kind:['bus','descent','child'][i%3],child:String(i),
        points:[[x,y],[end,y],[end,Math.floor(random()*100)]]};
    });
    paths.push(paths[0]!);
    expect(countUnexpectedFamilyPathJunctions(paths)).toBe(findUnexpectedFamilyPathJunctions(paths).length);
  }
});
