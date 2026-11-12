import type {ObservableFamilyModel} from './observable-family';
// @ts-ignore vendored ESM
import {planarFamily} from './family-graph-engine/planar.mjs';
// @ts-ignore vendored ESM reference geometry
import {countPathCrossings} from './family-graph-engine/route-optimization.mjs';

/** Select direct ancestors first. Partners form indivisible layout units;
 * partner closure prevents adding a later spouse from changing those units. */
export function ancestorCore(model:ObservableFamilyModel,rootId:string):ObservableFamilyModel {
  const people=new Set(model.individuals.map(person=>person.id));
  const selected=new Set<string>();
  const parents=new Map<string,string[]>();
  for(const family of model.families)for(const child of family.children)
    parents.set(child,[...(parents.get(child)??[]),...family.spouses]);
  const pending=[rootId];
  while(pending.length){
    const id=pending.pop()!;
    if(selected.has(id)||!people.has(id))continue;
    selected.add(id);pending.push(...(parents.get(id)??[]));
  }
  let changed=true;
  while(changed){
    changed=false;
    for(const family of model.families)if(family.spouses.some(id=>selected.has(id)))
      for(const id of family.spouses)if(!selected.has(id)&&people.has(id)){selected.add(id);changed=true;}
  }
  return {individuals:model.individuals.filter(person=>selected.has(person.id)),
    families:model.families.map(family=>({...family,spouses:family.spouses.filter(id=>selected.has(id)),children:family.children.filter(id=>selected.has(id))}))
      .filter(family=>family.spouses.length||family.children.length)};
}

/** Build an ancestor-scaffold candidate; the caller enforces the quality gate. */
export function calculateAncestorFirst(model:ObservableFamilyModel,gap:number,rootId:string,options:Record<string,any>={}) {
  const core=ancestorCore(model,rootId);
  if(!core.individuals.length)return null;
  const coreOptions={...options,annealAttempts:0};
  const seed=planarFamily(core,gap,'detailed',rootId,coreOptions)??planarFamily(core,gap,'relaxed',rootId,coreOptions);
  if(!seed)return null;
  const seedPositions=new Map<string,number>(seed.nodes.map((node:any)=>[node.id,node.x]));
  const searchOptions={...options,seedPositions,ancestorPolishPasses:4};
  // Retain the relaxed solver's partner orientations and placement rules;
  // the ancestor scaffold supplies branch order and room for collateral units.
  const layout=planarFamily(model,gap,'relaxed',rootId,searchOptions);
  return layout?{layout:{...layout,strategy:'ancestor-first',ancestorCorePeople:core.individuals.length},corePeople:core.individuals.length}:null;
}

/** Independently verify coverage and geometry before promoting a candidate. */
export function validAncestorLayout(model:ObservableFamilyModel,layout:any):boolean {
  if(!layout || !Array.isArray(layout.nodes) || !Array.isArray(layout.paths) || layout.nodes.length!==model.individuals.length)return false;
  const nodes=new Map<string,any>(layout.nodes.map((node:any)=>[node.id,node]));
  if(nodes.size!==model.individuals.length || model.individuals.some(person=>!nodes.has(person.id)))return false;
  if(![layout.boxW,layout.boxH,layout.width,layout.height].every(value=>Number.isFinite(value)&&value>0))return false;
  for(let i=0;i<layout.nodes.length;i++){
    const a=layout.nodes[i];
    if(![a.x,a.y].every(Number.isFinite))return false;
    for(let j=i+1;j<layout.nodes.length;j++){
      const b=layout.nodes[j];
      if(Math.abs(a.x-b.x)<layout.boxW-.001&&Math.abs(a.y-b.y)<layout.boxH-.001)return false;
    }
  }
  for(const path of layout.paths){
    if(!Array.isArray(path.points)||path.points.length<2)return false;
    for(let i=0;i<path.points.length;i++){
      const p=path.points[i],q=path.points[i-1];
      if(!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite))return false;
      if(q&&Math.abs(p[0]-q[0])>.0001&&Math.abs(p[1]-q[1])>.0001)return false;
    }
  }
  for(const family of model.families)if(family.spouses.length){
    if(family.spouses.length===2&&!layout.paths.some((path:any)=>path.family===family.id&&path.kind==='partner'
      &&family.spouses.every(id=>path.person_ids?.includes(id))))return false;
    for(const child of family.children)if(!layout.paths.some((path:any)=>path.family===family.id&&path.kind==='child'&&path.child===child))return false;
  }
  return countPathCrossings(layout.paths)===layout.crossings;
}

export function layoutPathLength(layout:any):number {
  return layout.paths.reduce((sum:number,path:any)=>sum+path.points.slice(1).reduce((length:number,p:number[],i:number)=>
    length+Math.abs(p[0]!-path.points[i][0])+Math.abs(p[1]!-path.points[i][1]),0),0);
}

export function preferAncestorLayout(candidate:any,baseline:any):boolean {
  return candidate.crossings<baseline.crossings || (candidate.crossings===baseline.crossings&&layoutPathLength(candidate)<=layoutPathLength(baseline)+.001);
}
