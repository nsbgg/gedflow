import Logic from './solver.mjs';
import Kiwi from './position-solver.mjs';
import { countAbstractCrossings } from './abstract-crossings.mjs';
import { avoidCardsOnPaths, countUnexpectedFamilyPathJunctions, countPathCrossings, countPathCrossingsTouching, findCardPathCollisions, findConflictingPathPairs, findFamilyPathJunctions, findHorizontalOverlaps, findPathCrossings, findUnexpectedFamilyPathJunctions, optimizeBusLanes, optimizePartnerPaths, routeScore, separateOverlappingBuses } from './route-optimization.mjs';

// Exact left-to-right constraints; no person is copied or relationship removed.
/** @param {string | null} rootId @param {{annealAttempts?: number, annealSeed?: number, annealPeakTemperature?: number, annealFloorTemperature?: number, annealCycle?: number, shouldCancel?: () => boolean, crossingScorer?: (edges: any[], focus?: Set<any> | null) => number, routeCounter?: (paths: any[], focus?: any[] | null) => number, seedPositions?: Map<string, number>, ancestorPolishPasses?: number, onStage?: (stage: string) => void}} searchOptions */
export function planarFamily(model, gap = 48, layoutMode = 'detailed', rootId = null, searchOptions = {}) {
  const scoreAbstractCrossings=searchOptions.crossingScorer??countAbstractCrossings;
  const scoreRouteCrossings=searchOptions.routeCounter??((routes,focus=null)=>focus?countPathCrossingsTouching(routes,focus):countPathCrossings(routes));
  searchOptions.onStage?.('start');
  const checkCancellation=()=>{if(searchOptions.shouldCancel?.())throw new Error("Layout request cancelled");};
  checkCancellation();
  const nodes=model.individuals.map(p=>({...p})), families=model.families;
  const largeModel=layoutMode === 'fast' || (layoutMode !== 'detailed' && nodes.length>600);
  if(!nodes.length || families.some(f=>f.spouses.length>2))return null;
  const byId=new Map(nodes.map(p=>[p.id,p])), parent=new Map(nodes.map(p=>[p.id,p.id]));
  const find=id=>parent.get(id)===id?id:find(parent.get(id));
  const childrenByParent=new Map(nodes.map(p=>[p.id,new Set()]));
  for(const f of families)for(const spouse of f.spouses)
    for(const child of f.children)childrenByParent.get(spouse)?.add(child);
  const isAncestor=(ancestor,descendant)=>{
    const pending=[ancestor],seen=new Set(pending);
    for(let i=0;i<pending.length;i++)for(const child of childrenByParent.get(pending[i])||[]){
      if(child===descendant)return true;
      if(!seen.has(child)){seen.add(child);pending.push(child);}
    }
    return false;
  };
  // A partnership between an ancestor and a descendant is still a relation,
  // but joining their cards into one partner block would collapse generations.
  for(const f of families)for(const id of f.spouses.slice(1)){
    const first=f.spouses[0];
    if(!isAncestor(first,id)&&!isAncestor(id,first))parent.set(find(id),find(first));
  }
  const groups=new Map();
  for(const p of nodes){const id=find(p.id);if(!groups.has(id))groups.set(id,{id,members:[],adj:[],rank:null});groups.get(id).members.push(p.id);}
  const group=id=>groups.get(find(id));
  for(const f of families)if(f.spouses.length)for(const c of f.children){const a=group(f.spouses[0]),b=group(c);a.adj.push([b,1]);b.adj.push([a,-1]);}
  for(const g of groups.values())if(g.rank===null){
    g.rank=0;const queue=[g];
    for(let i=0;i<queue.length;i++)for(const [n,d] of queue[i].adj){const rank=queue[i].rank+d;if(n.rank===null){n.rank=rank;queue.push(n);}else if(n.rank!==rank){
      // Cousin marriages and pedigree loops can imply two valid generation
      // distances for the same connected block. Keep the first deterministic
      // rank instead of rejecting the complete family graph.
    }}
    const min=Math.min(...queue.map(n=>n.rank));for(const n of queue)n.rank-=min;
  }
  for(const g of groups.values()){
    const links=new Map(g.members.map(id=>[id,new Set()]));
    for(const f of families)if(f.spouses.length===2 && f.spouses.every(id=>group(id)===g)){
      const [a,b]=f.spouses;links.get(a).add(b);links.get(b).add(a);
    }
    if(g.members.length>1){
      if(largeModel){
        // Large historical GEDCOM files can contain remarriage meshes rather
        // than a simple partner chain. Keep the whole connected partner block
        // visible in deterministic order and let the family channels route
        // around it instead of rejecting the complete tree.
        g.members.sort();
        continue;
      }
      if([...links.values()].every(s=>s.size<=2)){
        let id=g.members.find(id=>links.get(id).size===1);if(!id)return null;
        const chain=[];while(id){chain.push(id);id=[...links.get(id)].find(n=>!chain.includes(n));}if(chain.length!==g.members.length)return null;g.members=chain;
      }else{
        const center=g.members.find(id=>links.get(id).size===g.members.length-1);
        if(!center)return null;
        const fs=families.filter(f=>f.spouses.includes(center)).sort((a,b)=>b.children.length-a.children.length);
        if(fs.length!==g.members.length-1 || fs.slice(2).some(f=>f.children.length))return null;
        // A person can have only two immediate neighbours. Additional childless
        // partners stay in the same block and connect above it.
        const other=f=>f.spouses.find(id=>id!==center);
        g.members=[other(fs[0]),center,...fs.slice(1).map(other)];
        if(g.members.some(id=>families.some(f=>f.children.includes(id))))return null;
      }
    }
    // A second partner-side ordering candidate is evaluated later by the
    // routing sweep. Start with the opposite deterministic orientation so the
    // sweep can choose between both attachment sides.
    if(g.members.length===2)g.members.reverse();
  }
  const rows=[];for(const g of groups.values()){rows[g.rank]??=[];rows[g.rank].push(g);}
  const largeModelForOrdering=largeModel || rows.some(r=>r.length>100);
  // A sibling family should occupy one contiguous block in its generation.
  // If a child group belongs to more than one family, the blocks overlap;
  // that is the partnership case where an interleaving is intentional.
  const rawFamilyChildBlocks=[];
  for(const family of families){
    const byRank=new Map();
    for(const childId of family.children){
      const childGroup=group(childId);
      const block=byRank.get(childGroup.rank)??[];
      if(!block.includes(childGroup))block.push(childGroup);
      byRank.set(childGroup.rank,block);
    }
    for(const block of byRank.values())if(block.length>1)rawFamilyChildBlocks.push(block);
  }
  // Merge overlapping sibling blocks instead of dropping them. A partner
  // group can legitimately occur in more than one family; dropping the
  // complete block allowed unrelated people to be inserted between siblings.
  // The merged component keeps every connected family block contiguous while
  // still allowing the partner cards inside a group to remain together.
  const familyChildBlocks=[];
  for(const rawBlock of rawFamilyChildBlocks){
    let merged=rawBlock.slice();
    let changed=true;
    while(changed){
      changed=false;
      for(let index=familyChildBlocks.length-1;index>=0;index--){
        const existing=familyChildBlocks[index];
        if(existing[0]?.rank!==merged[0]?.rank || !existing.some(group=>merged.includes(group)))continue;
        merged=[...new Set([...existing,...merged])];
        familyChildBlocks.splice(index,1);
        changed=true;
      }
    }
    familyChildBlocks.push(merged);
  }
  // Keep sibling blocks as an ordering invariant during the general solver;
  // the later crossing-specific search has a controlled split-block escape.
  const enforceFamilyBlockContiguity=true;
  // Barycenter sorting works on individual groups and can otherwise pull an
  // unrelated group into the middle of a sibling family. Keep each sibling
  // block contiguous after every ordering pass. The block's internal order
  // remains the current age/relationship order; only the gap is removed.
  const compactFamilyBlocks=row=>{
    if(!enforceFamilyBlockContiguity)return;
    for(let pass=0;pass<familyChildBlocks.length;pass++){
      let changed=false;
      for(const block of familyChildBlocks){
        const members=block.filter(groupValue=>row.includes(groupValue));
        if(members.length<2)continue;
        const indexes=members.map(groupValue=>row.indexOf(groupValue)).sort((a,b)=>a-b);
        const first=indexes[0];
        const contiguous=indexes.every((value,index)=>value===first+index);
        if(contiguous)continue;
        const ordered=members.slice().sort((a,b)=>row.indexOf(a)-row.indexOf(b));
        const without=row.filter(groupValue=>!members.includes(groupValue));
        const insertAt=Math.min(first,without.length);
        without.splice(insertAt,0,...ordered);
        row.splice(0,row.length,...without);
        changed=true;
      }
      if(!changed)break;
    }
  };
  // Order whole sibling components as compound units. Their members may
  // reorder internally by their own barycentres, but unrelated families can
  // never be inserted between them during the generation sweep.
  const sortCompoundFamilyBlocks=(row,score)=>{
    const originalIndex=new Map(row.map((groupValue,index)=>[groupValue,index]));
    if(!enforceFamilyBlockContiguity){
      row.sort((a,b)=>score(a)-score(b)||originalIndex.get(a)-originalIndex.get(b));
      return;
    }
    const assigned=new Set(),units=[];
    for(const block of familyChildBlocks){
      const members=block.filter(groupValue=>originalIndex.has(groupValue));
      if(members.length<2)continue;
      members.sort((a,b)=>score(a)-score(b)||originalIndex.get(a)-originalIndex.get(b));
      members.forEach(groupValue=>assigned.add(groupValue));
      units.push({members,original:Math.min(...members.map(groupValue=>originalIndex.get(groupValue)))});
    }
    for(const groupValue of row)if(!assigned.has(groupValue))
      units.push({members:[groupValue],original:originalIndex.get(groupValue)});
    const unitScore=unit=>unit.members.reduce((sum,groupValue)=>sum+score(groupValue),0)/unit.members.length;
    units.sort((a,b)=>unitScore(a)-unitScore(b)||a.original-b.original);
    row.splice(0,row.length,...units.flatMap(unit=>unit.members));
  };
  let reordered=false;
  if(!largeModelForOrdering){
  const relaxedOrdering = layoutMode === 'relaxed';
  const requiredConstraints=[];
  const relaxedConstraints=[];
  const less=(a,b)=>a<b?`o:${a}:${b}`:Logic.not(`o:${b}:${a}`);
  const pointLess=(a,x,b,y)=>a!==b?less(a.id,b.id):x===y?null:x<y?Logic.not('flip:'+a.id):'flip:'+a.id;
  for(const row of rows)for(let i=0;i<row.length;i++)for(let j=i+1;j<row.length;j++)for(let k=j+1;k<row.length;k++){
    const a=less(row[i].id,row[j].id),b=less(row[j].id,row[k].id),c=less(row[i].id,row[k].id);
    requiredConstraints.push([Logic.or(Logic.not(a),Logic.not(b),c),Logic.or(a,b,Logic.not(c))]);
  }
  const edges=[];
  for(const f of families)if(f.spouses.length){const g=group(f.spouses[0]),x=f.spouses.reduce((s,id)=>s+g.members.indexOf(id),0)/f.spouses.length;for(const c of f.children){const cg=group(c);edges.push({f:f.id,g,x,cg,cx:cg.members.indexOf(c)});}}
  // Relaxed detailed omits only the global equivalence between the order of
  // two relationship channels. Local family geometry remains constrained.
  {
    for(let i=0;i<edges.length;i++)for(let j=i+1;j<edges.length;j++){
      const a=edges[i],b=edges[j];if(a.f===b.f || a.g.rank!==b.g.rank)continue;
      const s=pointLess(a.g,a.x,b.g,b.x),t=pointLess(a.cg,a.cx,b.cg,b.cx);
      if(s&&t){
        const constraint=[Logic.equiv(s,t)];
        if(relaxedOrdering){
          // Nearby channels are more useful first: they constrain the local
          // ordering without unnecessarily freezing distant branches.
          relaxedConstraints.push({constraint,score:Math.abs(a.x-b.x)+Math.abs(a.cx-b.cx)});
        }else requiredConstraints.push(constraint);
      }else if((!s||!t)&&!relaxedOrdering)return null;
    }
  }
  // Prefer the record's sibling order if it is compatible with planarity.
  const sibling=[];
  for(const f of families)for(let i=1;i<f.children.length;i++){
    const a=f.children[i-1],b=f.children[i];if(group(a).rank!==group(b).rank)continue;
    const v=pointLess(group(a),group(a).members.indexOf(a),group(b),group(b).members.indexOf(b));if(v)sibling.push(v);
  }
  const familyBlocks=[];
  for(const block of familyChildBlocks){
    const first=block[0],last=block.at(-1),row=rows[first.rank];
    for(const other of row)if(!block.includes(other))familyBlocks.push(Logic.or(less(other.id,first.id),less(last.id,other.id)));
  }
  const solveWith=(optional=[],preserveSiblingOrder=!relaxedOrdering,preserveFamilyBlocks=true)=>{
    const candidate=new Logic.Solver();
    for(const constraints of [...requiredConstraints,...optional])candidate.require(...constraints);
    // In relaxed detailed, crossings and family-block geometry have priority
    // over imported sibling/age order. Detailed mode keeps both whenever they
    // are compatible with the planar constraints.
    const assumptions=[...(preserveFamilyBlocks?familyBlocks:[]),...(preserveSiblingOrder?sibling:[])];
    return assumptions.length?candidate.solveAssuming(Logic.and(assumptions)):candidate.solve();
  };
  let sol;
  if(relaxedOrdering){
    // Re-introduce global channel-order constraints in bounded batches. A
    // whole batch is kept only when the family model remains satisfiable;
    // conflicting batches are omitted before the heuristic placement pass.
    const accepted=[];
    const candidates=relaxedConstraints.sort((a,b)=>a.score-b.score).slice(0,96);
    const tryBatch=batch=>{
      const constraints=batch.map(item=>item.constraint??item);
      const candidate=solveWith([...accepted,...constraints]);
      if(candidate){accepted.push(...constraints);return candidate;}
      return null;
    };
    for(let i=0;i<candidates.length;i+=48)tryBatch(candidates.slice(i,i+48));
    // Keep age order as a tie-breaker only when the accepted planar
    // constraints still allow it. Otherwise use the crossing-free solution.
    // Keep SAT tractable by solving the base model with sibling blocks intact;
    // the subsequent concrete route sweeps may relax that rule only when the
    // crossing-first score proves that splitting a block is beneficial.
    sol=solveWith(accepted,false,true)??solveWith(accepted,true,true)??solveWith(accepted,false,false);
    if(accepted.length<relaxedConstraints.length)reordered=true;
  }else{
    sol=solveWith();
  }
  if(!sol){
    const fallback=new Logic.Solver();
    for(const constraints of requiredConstraints)fallback.require(...constraints);
    sol=fallback.solve();reordered=true;
  }
  if(!sol)return null;
  sol.ignoreUnknownVariables();
  for(const row of rows)row.sort((a,b)=>sol.evaluate(less(a.id,b.id))?-1:1);
  for(const g of groups.values())if(sol.evaluate('flip:'+g.id))g.members.reverse();
  if(relaxedOrdering){
    // The relaxed solver deliberately leaves some global channel order free.
    // Use that freedom to pull connected family blocks toward their parents
    // and children before calculating exact X positions. This is a standard
    // barycenter sweep: it reduces edge length and crossings while keeping
    // partner groups intact.
    const neighbours=new Map([...groups.values()].map(g=>[g,[]]));
    const parentAnchors=new Map([...groups.values()].map(g=>[g,[]]));
    const childAnchors=new Map([...groups.values()].map(g=>[g,[]]));
    for(const family of families)if(family.spouses.length){
      const parentGroup=group(family.spouses[0]);
      for(const childId of family.children){
        const childGroup=group(childId);
        if(parentGroup!==childGroup){
          neighbours.get(parentGroup).push(childGroup);
          neighbours.get(childGroup).push(parentGroup);
          // A parent group is anchored to the actual child position inside a
          // partner block. This keeps parents of the left partner left and
          // parents of the right partner right whenever the ordering allows.
          const childIndex=childGroup.members.indexOf(childId);
          const childOffset=childIndex-(childGroup.members.length-1)/2;
          const side=Math.sign(childOffset);
          parentAnchors.get(parentGroup).push({group:childGroup,offset:childOffset,side});
          const parentOffset=family.spouses.reduce((sum,id)=>sum+parentGroup.members.indexOf(id),0)/family.spouses.length-(parentGroup.members.length-1)/2;
          childAnchors.get(childGroup).push({group:parentGroup,parentOffset,childOffset,parentCenter:(parentGroup.members.length-1)/2,childCenter:(childGroup.members.length-1)/2,side});
        }
      }
    }
    const original=new Map(rows.flatMap(row=>row.map((g,index)=>[g,index])));
    const position=new Map();
    let bestOrderScore={crossings:Number.POSITIVE_INFINITY,length:Number.POSITIVE_INFINITY};
    let bestRows=rows.map(row=>row.slice());
    for(let pass=0;pass<48;pass++){
      for(const row of rows)row.forEach((g,index)=>position.set(g,index));
      // Deliberately sweep only from parents toward children. A symmetric
      // sweep lets distant descendants pull their parents sideways again;
      // this asymmetric pass maximizes the number of children directly below
      // their parent block.
      for(let rowIndex=1;rowIndex<rows.length;rowIndex++){
        const row=rows[rowIndex];
        const average=g=>{
            let weighted=0,total=0;
            for(const anchor of childAnchors.get(g)){
              const parentPosition=position.get(anchor.group);
              if(parentPosition===undefined)continue;
              weighted+=(parentPosition+anchor.parentOffset+anchor.parentCenter-anchor.childOffset-anchor.childCenter)*18;
              total+=18;
            }
            for(const anchor of parentAnchors.get(g)){
              const anchorPosition=position.get(anchor.group);
              if(anchorPosition===undefined)continue;
              weighted+=(anchorPosition+anchor.offset)*18;
              total+=18;
            }
            for(const neighbour of neighbours.get(g)){
              const neighbourPosition=position.get(neighbour);
              if(neighbourPosition===undefined)continue;
              // Direct parents dominate the position. More distant ancestors
              // and descendants must not pull a child across the generation.
              const rankDistance=g.rank-neighbour.rank;
              const weight=rankDistance>0?12/rankDistance:rankDistance===0?0.1:0;
              if(!weight)continue;
              weighted+=neighbourPosition*weight;
              total+=weight;
            }
            return total?weighted/total:original.get(g);
        };
        sortCompoundFamilyBlocks(row,average);
        row.forEach((g,index)=>position.set(g,index));
      }
      // Sweep back from children to parents as well. A partner's own family
      // should stay on that partner's side of the relationship: the left
      // partner pulls its parent groups left, the right partner pulls them
      // right. This is intentionally only an ordering pass; the exact X
      // solver below still decides the final card positions.
      for(let rowIndex=rows.length-2;rowIndex>=0;rowIndex--){
        const row=rows[rowIndex];
        const average=g=>{
          let weighted=0,total=0;
          for(const anchor of parentAnchors.get(g)){
            const childPosition=position.get(anchor.group);
            if(childPosition===undefined)continue;
            const sideBias=(anchor.side||0)*0.9;
            weighted+=(childPosition+anchor.offset+sideBias)*30;
            total+=30;
          }
          return total?weighted/total:original.get(g);
        };
        sortCompoundFamilyBlocks(row,average);
        row.forEach((g,index)=>position.set(g,index));
      }
      // Use the final barycenter ordering as the baseline for a partner sweep.
      const relationEdges=families.filter(f=>f.spouses.length).flatMap(f=>f.children.map(childId=>({
        from:group(f.spouses[0]),to:group(childId),spouses:f.spouses,childId
      })));
      const edgeCoordinate=(edge,source)=>{
        const target=source?edge.from:edge.to;
        const ids=source?edge.spouses:[edge.childId];
        const offsets=ids.map(id=>target.members.indexOf(id)).filter(value=>value>=0);
        const row=rows[target.rank]||[];
        const precedingWidth=row.slice(0,row.indexOf(target)).reduce((sum,groupValue)=>sum+groupValue.members.length,0);
        return precedingWidth+(offsets.length?offsets.reduce((sum,value)=>sum+value,0)/offsets.length:0);
      };
      const crosses=(a,b)=>{
        if(a.from===b.from||a.to===b.to||a.from.rank!==b.from.rank||a.to.rank!==b.to.rank)return false;
        const source=edgeCoordinate(a,true)-edgeCoordinate(b,true);
        const target=edgeCoordinate(a,false)-edgeCoordinate(b,false);
        return source*target<0;
      };
      const scoreForGroups=groupSet=>{
        const affected=relationEdges.filter(edge=>groupSet.has(edge.from)||groupSet.has(edge.to));
        const affectedSet=new Set(affected);
        let crossings=0,length=0,orientation=0,siblingGapPenalty=0;
        for(const edge of affected)length+=Math.abs(edgeCoordinate(edge,true)-edgeCoordinate(edge,false));
        // A gap between siblings is more harmful when that family already
        // participates in crossings. This makes the optimizer preserve the
        // most collision-prone sibling blocks first, while leaving harmless
        // blocks flexible when a global ordering needs room.
        for(const block of familyChildBlocks){
          const blockMembers=block.filter(groupValue=>position.has(groupValue));
          if(blockMembers.length<2)continue;
          const blockPositions=blockMembers.map(groupValue=>position.get(groupValue)).sort((a,b)=>a-b);
          const gap=blockPositions.at(-1)-blockPositions[0]+1-blockPositions.length;
          if(gap<=0)continue;
          const blockSet=new Set(blockMembers);
          const blockDegree=relationEdges.reduce((count,edge)=>count+Number(blockSet.has(edge.to)),0);
          siblingGapPenalty+=gap*(1+blockDegree);
        }
        // A pair's midpoint is invariant when its cards are reversed. Add a
        // side-aware alignment term so a partner swap can still be selected
        // when it improves the left/right attachment of that partner's own
        // parent and child branches.
        for(const family of families)if(family.spouses.length){
          const parentGroup=group(family.spouses[0]);
          const touches=groupSet.has(parentGroup)||family.children.some(childId=>groupSet.has(group(childId)));
          if(!touches)continue;
          const parentPosition=position.get(parentGroup);
          if(parentPosition===undefined)continue;
          const parentOffset=family.spouses.reduce((sum,id)=>sum+parentGroup.members.indexOf(id),0)/family.spouses.length-(parentGroup.members.length-1)/2;
          for(const childId of family.children){
            const childGroup=group(childId),childPosition=position.get(childGroup);
            if(childPosition===undefined)continue;
            const childOffset=childGroup.members.indexOf(childId)-(childGroup.members.length-1)/2;
            orientation+=Math.abs(childPosition-(parentPosition+parentOffset-childOffset));
          }
        }
        // Only pairs containing an affected edge can change. Scan from the
        // affected edges instead of rescanning every edge pair for every
        // candidate exchange.
        for(let i=0;i<relationEdges.length;i++){
          const a=relationEdges[i];
          if(!affectedSet.has(a))continue;
          for(let j=0;j<relationEdges.length;j++){
            if(i===j)continue;
            const b=relationEdges[j];
            if(affectedSet.has(b)&&j<i)continue;
            if(crosses(a,b))crossings++;
          }
        }
        return crossings*1000000000+siblingGapPenalty*1000+length+orientation*100;
      };
      // Partner sweep: test every partnership independently for the first
      // barycenter rounds. Each accepted reversal changes the input for the
      // next partnership and for the next round, so later tests see the
      // current best state without making the large-model layout unbounded.
      if(pass<16){
        const partnerCandidates=[...groups.values()]
          .filter(partnerGroup=>partnerGroup.members.length===2)
          .map(partnerGroup=>({partnerGroup,degree:relationEdges.filter(edge=>edge.from===partnerGroup||edge.to===partnerGroup).length}))
          .filter(candidate=>candidate.degree)
          .sort((a,b)=>b.degree-a.degree)
          .map(candidate=>candidate.partnerGroup);
        for(const partnerGroup of partnerCandidates){
          const before=scoreForGroups(new Set([partnerGroup]));
          partnerGroup.members.reverse();
          const candidate=scoreForGroups(new Set([partnerGroup]));
          if(candidate<before)reordered=true;
          else partnerGroup.members.reverse();
        }
        // A family segment is the contiguous set of sibling groups created
        // above. Test reversing the complete segment as one unit as well as
        // reversing partner cards inside a group. This keeps siblings
        // together while allowing a whole family branch to choose the side
        // that produces fewer crossings.
        const seenSegments=new Set();
        for(const segment of familyChildBlocks){
          const groupsInSegment=segment.filter(groupValue=>groupValue.rank>=0);
          if(groupsInSegment.length<2)continue;
          const key=groupsInSegment.map(groupValue=>groupValue.id).sort().join('|');
          if(seenSegments.has(key))continue;
          seenSegments.add(key);
          const groupSet=new Set(groupsInSegment);
          const before=scoreForGroups(groupSet);
          const reversed=groupsInSegment.slice().reverse();
          const row=rows[groupsInSegment[0].rank];
          const indexes=groupsInSegment.map(groupValue=>row.indexOf(groupValue));
          indexes.forEach((index,value)=>{row[index]=reversed[value];});
          const candidate=scoreForGroups(groupSet);
          if(candidate<before)reordered=true;
          else indexes.forEach((index,value)=>{row[index]=groupsInSegment[value];});
        }
        // Exchange adjacent layout units. A unit is one group (a person or a
        // couple) or a contiguous family segment. This directly tests the
        // case where a person on the left should move past a couple on the
        // right, while never splitting a sibling segment.
        if(pass<10){
          for(const row of rows){
            const units=[];
            const indexOf=new Map(row.map((groupValue,index)=>[groupValue,index]));
            let index=0;
            while(index<row.length){
              const current=row[index];
              const segment=familyChildBlocks
                .filter(value=>value.length>1&&value.includes(current)&&value.every(groupValue=>groupValue.rank===current.rank))
                .sort((a,b)=>b.length-a.length)
                .find(value=>{
                  const indexes=value.map(groupValue=>indexOf.get(groupValue)).sort((a,b)=>a-b);
                  return indexes[0]===index&&indexes.every((value,offset)=>value===index+offset);
                });
              const unit=segment?row.slice(index,index+segment.length):[current];
              units.push(unit);index+=unit.length;
            }
            for(let sweep=0;sweep<4;sweep++){
              let changed=false;
              for(let unitIndex=0;unitIndex<units.length-1;unitIndex++){
                const left=units[unitIndex],right=units[unitIndex+1];
                const groupSet=new Set([...left,...right]);
                const before=scoreForGroups(groupSet);
                const firstIndex=row.indexOf(left[0]);
                row.splice(firstIndex,left.length+right.length,...right,...left);
                const candidate=scoreForGroups(groupSet);
                if(candidate<before){
                  units[unitIndex]=right;units[unitIndex+1]=left;
                  reordered=true;changed=true;
                }else row.splice(firstIndex,left.length+right.length,...left,...right);
              }
              if(!changed)break;
            }
          }
        }
      }
      let crossings=0;
      for(let i=0;i<relationEdges.length;i++)for(let j=i+1;j<relationEdges.length;j++){
        const a=relationEdges[i],b=relationEdges[j];
        if(a.from===b.from||a.to===b.to||a.from.rank!==b.from.rank||a.to.rank!==b.to.rank)continue;
        if(crosses(a,b))crossings++;
      }
      const length=relationEdges.reduce((sum,edge)=>sum+
        Math.abs(edgeCoordinate(edge,true)-edgeCoordinate(edge,false)),0);
      if(crossings<bestOrderScore.crossings ||
        (crossings===bestOrderScore.crossings && length<bestOrderScore.length)){
        bestOrderScore={crossings,length};
        bestRows=rows.map(row=>row.slice());
      }
      if(crossings<=50)break;
    }
    for(let rowIndex=0;rowIndex<rows.length;rowIndex++)rows[rowIndex].splice(0,rows[rowIndex].length,...bestRows[rowIndex]);
  }
  } else {
    // The exact Logic.Solver ordering uses O(n^3) clauses and intentionally
    // stops at interactive-sized models. Keep the same planarFamily renderer
    // for large GEDCOM files and use barycenter sweeps for row ordering.
    const neighbours=new Map([...groups.values()].map(g=>[g,[]]));
    const parentAnchors=new Map([...groups.values()].map(g=>[g,[]]));
    const childAnchors=new Map([...groups.values()].map(g=>[g,[]]));
    for(const family of families)if(family.spouses.length){
      const parentGroup=group(family.spouses[0]);
      for(const childId of family.children){
        const childGroup=group(childId);
        if(parentGroup!==childGroup){
          neighbours.get(parentGroup).push(childGroup);
          neighbours.get(childGroup).push(parentGroup);
          const childIndex=childGroup.members.indexOf(childId);
          const childOffset=childIndex-(childGroup.members.length-1)/2;
          const side=Math.sign(childOffset);
          parentAnchors.get(parentGroup).push({group:childGroup,offset:childOffset,side});
          const parentOffset=family.spouses.reduce((sum,id)=>sum+parentGroup.members.indexOf(id),0)/family.spouses.length-(parentGroup.members.length-1)/2;
          childAnchors.get(childGroup).push({group:parentGroup,parentOffset,childOffset,parentCenter:(parentGroup.members.length-1)/2,childCenter:(childGroup.members.length-1)/2,side});
        }
      }
    }
    const initialRows=rows.map(row=>row.slice().sort((a,b)=>a.id.localeCompare(b.id)));
    const indexOf=new Map();
    const orderingScore=()=>{
      for(const row of rows)row.forEach((group,index)=>indexOf.set(group,index));
      const edges=[];
      let length=0;
      for(const family of families)if(family.spouses.length){
        const parentGroup=group(family.spouses[0]);
        const parentIndex=indexOf.get(parentGroup);
        for(const childId of family.children){
          const childGroup=group(childId);
          if(parentGroup===childGroup||childGroup.rank!==parentGroup.rank+1)continue;
          const childIndex=indexOf.get(childGroup);
          edges.push({family:family.id,parentGroup,childGroup,parentIndex,childIndex,
            parentRank:parentGroup.rank,childRank:childGroup.rank});
          length+=Math.abs(parentIndex-childIndex);
        }
      }
      let crossings=0;
      for(let first=0;first<edges.length;first++)for(let second=first+1;second<edges.length;second++){
        const a=edges[first],b=edges[second];
        if(a.family===b.family||a.parentRank!==b.parentRank||a.childRank!==b.childRank||
          a.parentGroup===b.parentGroup||a.childGroup===b.childGroup)continue;
        if((a.parentIndex-b.parentIndex)*(a.childIndex-b.childIndex)<0)crossings++;
      }
      return [crossings,length];
    };
    const betterOrderingScore=(candidate,current)=>candidate[0]<current[0]||
      (candidate[0]===current[0]&&candidate[1]<current[1]-0.001);
    let bestRows=initialRows.map(row=>row.slice());
    let bestOrderingScore=[Number.POSITIVE_INFINITY,Number.POSITIVE_INFINITY];
    // Barycenter sweeps converge to local minima, and alphabetical input
    // order can lock a large GEDCOM into an avoidable one. Try several stable
    // seeded starting orders, then keep the best crossing/edge-length result.
    // This is deterministic across reloads and preserves sibling blocks.
    const orderHash=(id,seed)=>{
      let hash=(2166136261^seed)>>>0;
      for(let index=0;index<id.length;index++)hash=Math.imul(hash^id.charCodeAt(index),16777619)>>>0;
      return hash;
    };
    const startCount=largeModelForOrdering?8:1;
    for(let start=0;start<startCount;start++){
      rows.forEach((row,index)=>{
        row.splice(0,row.length,...initialRows[index]);
        if(start===1)row.reverse();
        else if(start>1)row.sort((a,b)=>orderHash(a.id,start)-orderHash(b.id,start)||a.id.localeCompare(b.id));
        compactFamilyBlocks(row);
      });
      for(let sweep=0;sweep<12;sweep++){
        for(const row of rows)row.forEach((group,index)=>indexOf.set(group,index));
        for(let rowIndex=1;rowIndex<rows.length;rowIndex++){
          const row=rows[rowIndex];
          const score=group=>{
            let weighted=0,total=0;
            for(const anchor of childAnchors.get(group)){
              const parentPosition=indexOf.get(anchor.group);
              if(parentPosition===undefined)continue;
              weighted+=(parentPosition+anchor.parentOffset+anchor.parentCenter-anchor.childOffset-anchor.childCenter)*18;
              total+=18;
            }
            for(const anchor of parentAnchors.get(group)){
              const value=indexOf.get(anchor.group);
              if(value===undefined)continue;
              weighted+=(value+anchor.offset)*18;
              total+=18;
            }
            for(const neighbour of neighbours.get(group)){
              const value=indexOf.get(neighbour);
              if(value===undefined)continue;
              const distance=group.rank-neighbour.rank;
              const weight=distance>0?12/distance:distance===0?0.1:0;
              if(!weight)continue;
              weighted+=value*weight;
              total+=weight;
            }
            return total?weighted/total:indexOf.get(group);
          };
          sortCompoundFamilyBlocks(row,score);
          row.forEach((group,index)=>indexOf.set(group,index));
        }
        // Reverse sweep for partner-side parent placement. Keep this separate
        // from the top-down pass so child alignment remains the dominant rule.
        for(let rowIndex=rows.length-2;rowIndex>=0;rowIndex--){
          const row=rows[rowIndex];
          const score=group=>{
            let weighted=0,total=0;
            for(const anchor of parentAnchors.get(group)){
              const childPosition=indexOf.get(anchor.group);
              if(childPosition===undefined)continue;
              weighted+=(childPosition+anchor.offset+(anchor.side||0)*0.9)*30;
              total+=30;
            }
            return total?weighted/total:indexOf.get(group);
          };
          sortCompoundFamilyBlocks(row,score);
          row.forEach((group,index)=>indexOf.set(group,index));
        }
      }
      const candidate=orderingScore();
      if(betterOrderingScore(candidate,bestOrderingScore)){
        bestOrderingScore=candidate;
        bestRows=rows.map(row=>row.slice());
      }
    }
    rows.forEach((row,index)=>row.splice(0,row.length,...bestRows[index]));
    reordered=true;
  }
  // Relaxed detailed prioritizes planar routing over canvas width. Give each
  // partner block more room instead of forcing dense rows and later allowing
  // relationship channels to compete for the same corridor.
  // Keep relaxed detailed readable without applying the former wide corridor
  // to every sibling. Extra width is still available through the ordering and
  // routing constraints where it is actually needed.
  searchOptions.onStage?.('ordered');
  // An ancestor layout supplies stable branch anchors. Extend those anchors
  // through the remaining relationships, then insert whole partner/sibling
  // units. Coordinates remain free to expand for the added people.
  if(searchOptions.seedPositions?.size){
    const anchors=new Map();
    for(const g of groups.values()){
      const xs=g.members.map(id=>searchOptions.seedPositions.get(id)).filter(Number.isFinite);
      if(xs.length)anchors.set(g,xs.reduce((sum,x)=>sum+x,0)/xs.length);
      if(g.members.length===2&&g.members.every(id=>searchOptions.seedPositions.has(id)))
        g.members.sort((a,b)=>searchOptions.seedPositions.get(a)-searchOptions.seedPositions.get(b));
    }
    const propagated=new Map(anchors);
    for(let pass=0;pass<groups.size;pass++){
      const additions=[];
      for(const g of groups.values())if(!propagated.has(g)){
        const values=g.adj.map(([neighbour])=>propagated.get(neighbour)).filter(Number.isFinite);
        if(values.length)additions.push([g,values.reduce((sum,x)=>sum+x,0)/values.length]);
      }
      if(!additions.length)break;
      for(const [g,x] of additions)propagated.set(g,x);
    }
    for(const row of rows)sortCompoundFamilyBlocks(row,g=>propagated.get(g)??0);
  }
  const parentFamiliesByChild=new Map();
  for(const family of families)for(const childId of family.children){
    if(!parentFamiliesByChild.has(childId))parentFamiliesByChild.set(childId,[]);
    parentFamiliesByChild.get(childId).push(family);
  }
  const boxW=164,boxH=54,step=boxW+(layoutMode==='relaxed'?Math.max(gap,64):gap);
  // Translate entire partner blocks. Local parent/child centres determine x;
  // generation rows never receive an artificial shared canvas centre.
  if(largeModelForOrdering){
    // Kiwi's constraint matrix is excellent for focused trees but becomes
    // super-linear for multi-thousand-person GEDCOM files. Preserve the same
    // card/path renderer with a compact, non-overlapping row placement.
    // Compact family blocks before calculating X coordinates. Reordering them
    // after placement would leave the old coordinates attached to the groups
    // and make a visually contiguous family remain physically far apart.
    for(const row of rows){
      const blocks=familyChildBlocks.filter(block=>block[0].rank===row[0]?.rank);
      const groupToBlock=new Map();
      for(const block of blocks)for(const childGroup of block)groupToBlock.set(childGroup,block);
      const index=new Map(row.map((group,position)=>[group,position]));
      const seen=new Set(),units=[];
      for(const group of row){
        if(seen.has(group))continue;
        const block=groupToBlock.get(group);
        if(!block){seen.add(group);units.push({position:index.get(group),groups:[group]});continue;}
        const members=block.slice().sort((a,b)=>index.get(a)-index.get(b));
        members.forEach(member=>seen.add(member));
        units.push({position:Math.min(...members.map(member=>index.get(member))),groups:members});
      }
      units.sort((a,b)=>a.position-b.position);
      row.splice(0,row.length,...units.flatMap(unit=>unit.groups));
    }
    const parentAnchors=new Map([...groups.values()].map(groupValue=>[groupValue,[]]));
    const childAnchors=new Map([...groups.values()].map(groupValue=>[groupValue,[]]));
    for(const family of families)if(family.spouses.length){
      const parentGroup=group(family.spouses[0]);
      for(const childId of family.children){
        const childGroup=group(childId);
        if(parentGroup===childGroup)continue;
        const childOffset=childGroup.members.indexOf(childId)-(childGroup.members.length-1)/2;
        const parentOffset=family.spouses.reduce((sum,id)=>sum+parentGroup.members.indexOf(id),0)/family.spouses.length-(parentGroup.members.length-1)/2;
        parentAnchors.get(parentGroup).push({group:childGroup,offset:childOffset,side:Math.sign(childOffset)});
        childAnchors.get(childGroup).push({group:parentGroup,parentOffset,childOffset,
          parentCenter:(parentGroup.members.length-1)/2,childCenter:(childGroup.members.length-1)/2,side:Math.sign(childOffset)});
      }
    }
    const groupX=new Map();
    for(const row of rows){
      let x=0;
      for(const g of row){groupX.set(g,x);x+=g.members.length*step;}
    }
    // Place each generation from its direct parent anchors, then compact it
    // from left to right so cards never overlap. This keeps the large-model
    // path from discarding the parent/child alignment calculated above.
    for(let pass=0;pass<6;pass++)for(let rowIndex=1;rowIndex<rows.length;rowIndex++){
      const row=rows[rowIndex];
      const desired=row.map((g,index)=>{
        const targets=childAnchors.get(g).map(anchor=>{
          const parentX=groupX.get(anchor.group);
          return parentX===undefined?undefined:parentX+(anchor.parentOffset+anchor.parentCenter-anchor.childOffset-anchor.childCenter)*step;
        }).filter(value=>value!==undefined);
        return targets.length?targets.reduce((sum,value)=>sum+value,0)/targets.length:(groupX.get(g)??index*step);
      });
      // Keep siblings close as a family block. Their individual parent
      // targets determine the block centre, while the children themselves
      // receive only the minimum non-overlapping spacing.
      const groupIndex=new Map(row.map((g,index)=>[g,index]));
      for(const block of familyChildBlocks.filter(value=>value[0].rank===row[0]?.rank)){
        const members=block.slice().sort((a,b)=>groupIndex.get(a)-groupIndex.get(b));
        const memberIndexes=members.map(g=>groupIndex.get(g)).filter(index=>index!==undefined);
        if(memberIndexes.length<2)continue;
        const totalWidth=members.reduce((sum,g)=>sum+g.members.length*step,0);
        const centre=members.reduce((sum,g,index)=>sum+desired[memberIndexes[index]]+(g.members.length-1)*step/2,0)/members.length;
        let cursor=centre-totalWidth/2;
        for(const g of members){
          const index=groupIndex.get(g);
          desired[index]=cursor;
          cursor+=g.members.length*step;
        }
      }
      const x=desired.slice();
      // Resolve collisions with the smallest local displacement possible.
      // The reverse pass is important: it moves an earlier group left when a
      // later child has a better parent-centre target instead of pushing every
      // later child farther and farther away from its parents.
      for(let sweep=0;sweep<4;sweep++){
        let cursor=-Infinity;
        for(let index=0;index<row.length;index++){
          x[index]=Math.max(x[index],cursor);
          cursor=x[index]+row[index].members.length*step;
        }
        for(let index=row.length-2;index>=0;index--){
          const latest=x[index+1]-row[index].members.length*step;
          if(x[index]>latest)x[index]=latest;
        }
      }
      const minimum=Math.min(0,...x);
      row.forEach((g,index)=>groupX.set(g,x[index]-minimum));
    }
    // Bottom-up soft centering pass. Parents are pulled toward the midpoint
    // of their direct children, but only after the child row already has a
    // valid non-overlapping order. The limited pull keeps children close to
    // the family while allowing the global ordering to remain asymmetric
    // when centering would create a crossing.
    const reflowGeneration=(row,desired)=>{
      const blocks=[];
      let offset=0;
      for(let index=0;index<row.length;index++){
        blocks.push({start:index,end:index,mean:desired[index]-offset,count:1});
        while(blocks.length>1&&blocks.at(-2).mean>blocks.at(-1).mean){
          const right=blocks.pop(),left=blocks.pop(),count=left.count+right.count;
          blocks.push({start:left.start,end:right.end,
            mean:(left.mean*left.count+right.mean*right.count)/count,count});
        }
        offset+=row[index].members.length*step;
      }
      offset=0;
      let blockIndex=0;
      const x=row.map((groupValue,index)=>{
        while(index>blocks[blockIndex].end)blockIndex++;
        const position=blocks[blockIndex].mean+offset;
        offset+=groupValue.members.length*step;
        return position;
      });
      const minimum=Math.min(0,...x);
      row.forEach((groupValue,index)=>groupX.set(groupValue,x[index]-minimum));
    };
    for(let pass=0;pass<3;pass++)for(let rowIndex=rows.length-2;rowIndex>=0;rowIndex--){
      const row=rows[rowIndex];
      const desired=row.map(groupValue=>{
        const current=groupX.get(groupValue)??0;
        const anchors=parentAnchors.get(groupValue)||[];
        const childCenters=anchors.map(anchor=>{
          const childX=groupX.get(anchor.group);
          return childX===undefined?undefined:childX+(anchor.group.members.length-1)*step/2;
        }).filter(value=>value!==undefined);
        if(!childCenters.length)return current;
        const childCentre=childCenters.reduce((sum,value)=>sum+value,0)/childCenters.length;
        const parentCentre=current+(groupValue.members.length-1)*step/2;
        return current+(childCentre-parentCentre)*0.45;
      });
      reflowGeneration(row,desired);
    }
    for(const row of rows)for(const g of row)g.members.forEach((id,index)=>Object.assign(byId.get(id),{x:groupX.get(g)+index*step,rank:g.rank}));
  }else{
    const positions=new Kiwi.Solver(), variables=new Map([...groups.values()].map(g=>[g,new Kiwi.Variable(g.id)]));
    const {Expression,Constraint,Operator,Strength}=Kiwi;
    const at=id=>new Expression(variables.get(group(id)),group(id).members.indexOf(id)*step);
    const constrain=(expr,op,rhs,strength=Strength.required)=>positions.addConstraint(new Constraint(expr,op,rhs,strength));
    for(const row of rows){
      for(const g of row)constrain(new Expression(variables.get(g)),Operator.Ge,0);
      for(let i=1;i<row.length;i++){
        const a=row[i-1],b=row[i],distance=a.members.length*step;
        const separation=new Expression(variables.get(b),[-1,variables.get(a)]);
        constrain(separation,Operator.Ge,distance);
        constrain(separation,Operator.Eq,distance,0.01);
      }
    }
    const order=new Map(rows.flatMap(row=>row.flatMap(g=>g.members)).map((id,i)=>[id,i]));
    for(const f of families)if(f.spouses.length&&f.children.length){
      const kids=[...f.children].sort((a,b)=>order.get(a)-order.get(b));
      const parents=f.spouses.map(at).reduce((a,b)=>a.plus(b)).divide(f.spouses.length);
      const first=at(kids[0]),last=at(kids.at(-1));
      // Keep siblings in one compact local block. Parent-centering is useful
      // for the family bus, but without this constraint each child can follow
      // a different global barycentre and unrelated groups get inserted
      // between siblings. Preserve partner groups as one unit and only add
      // the constraint when adjacent children belong to different groups.
      for(let i=1;i<kids.length;i++){
        const previous=group(kids[i-1]),current=group(kids[i]);
        if(previous===current || previous.rank!==current.rank)continue;
        const siblingGap=new Expression(variables.get(current),[-1,variables.get(previous)]);
        constrain(siblingGap,Operator.Eq,previous.members.length*step,1000);
      }
      // Children must remain separate cards. Their shared relationship bus
      // is centered as a group instead of forcing the first and last child
      // onto the same X coordinate.
      constrain(parents.minus(first),Operator.Ge,0,10);
      constrain(parents.minus(last),Operator.Le,0,10);
      // Keep parents centered over their children whenever the ordering can
      // support it. Relaxed detailed gives this a strong preference because
      // the canvas is allowed to grow horizontally; only the required
      // ordering/separation constraints may override the centered position.
      // Do not center parents over their children. Keeping the parent block
      // free lets the planar ordering and non-crossing constraints choose the
      // shorter, clearer routing when several family buses compete.
    }
    // Relaxed detailed must be allowed to translate a whole generation. The
    // old left-edge anchor forced the first child group to x=0 even when its
    // parents were far to the right, producing unnecessarily long buses.
    if(layoutMode!=='relaxed')for(const row of rows)constrain(new Expression(variables.get(row[0])),Operator.Eq,0,0.001);
    positions.updateVariables();
    for(const g of groups.values())g.members.forEach((id,i)=>Object.assign(byId.get(id),{x:variables.get(g).value()+i*step,rank:g.rank}));
  }
  const left=Math.min(...nodes.map(p=>p.x));
  for(const p of nodes)p.x=Math.round((p.x-left+boxW/2+40)*1e6)/1e6;
  const width=Math.max(420,...nodes.map(p=>p.x+boxW/2+40));
  const paths=[],unions=[];
  // Search uses points only. Final lane routing materializes SVG strings once.
  const push=(f,kind,pts,extra={})=>paths.push({family:f.id,kind,status:f.status,points:pts,...extra});
  const childRelationOffsets=new Map();
  // Relationship membership is fixed during a layout run. Only attachment
  // ordering changes; single-parent-family children always have zero offset.
  const relationsByChild=new Map();
  for(const family of families)if(family.spouses.length)for(const childId of family.children){
    if(!relationsByChild.has(childId))relationsByChild.set(childId,[]);
    relationsByChild.get(childId).push(family);
  }
  const sharedChildRelations=[...relationsByChild].filter(([,relations])=>relations.length>1);
  const updateChildRelationOffsets=()=>{
    childRelationOffsets.clear();
    for(const [childId,originalRelations] of sharedChildRelations){
      const parentCenter=family=>family.spouses.reduce((sum,id)=>sum+(byId.get(id)?.x??0),0)/family.spouses.length;
      const relations=originalRelations.slice().sort((a,b)=>parentCenter(a)-parentCenter(b)||a.id.localeCompare(b.id));
      const spacing=Math.min(18,(boxW-24)/(relations.length-1));
      childRelationOffsets.set(childId,new Map(relations.map((family,index)=>[family.id,(index-(relations.length-1)/2)*spacing])));
    }
  };
  const childAnchorX=(family,child)=>child.x+(childRelationOffsets.get(child.id)?.get(family.id)??0);
  const familyChildren=family=>family.children.map(id=>byId.get(id)).filter(Boolean).map(child=>({...child,x:childAnchorX(family,child)}));
  updateChildRelationOffsets();
  const rowRoutes=rows.map((row,r)=>families.filter(f=>f.spouses.length&&group(f.spouses[0]).rank===r).map(f=>{
    const ps=f.spouses.map(id=>byId.get(id)).sort((a,b)=>a.x-b.x),x=(ps[0].x+ps.at(-1).x)/2,kids=familyChildren(f);
    return {f,ps,x,kids,lo:Math.min(x,...kids.map(p=>p.x)),hi:Math.max(x,...kids.map(p=>p.x)),next:new Set(),degree:0};
  }));
  let y=90;
  for(let r=0;r<rows.length;r++){
    for(const g of rows[r])for(const id of g.members)byId.get(id).y=y;
    const active=rowRoutes[r].filter(a=>a.kids.length);
    let lane=0;
    if(largeModelForOrdering&&active.length>0){
      // Interval colouring avoids the O(families²) dependency scan needed by
      // the exact small-model routing pass.
      const laneEnds=[];
      for(const route of [...active].sort((a,b)=>a.lo-b.lo||a.hi-b.hi)){
        let routeLane=laneEnds.findIndex(end=>end<route.lo);
        if(routeLane<0){routeLane=laneEnds.length;laneEnds.push(route.hi);}else laneEnds[routeLane]=route.hi;
        route.busY=y+boxH/2+38+routeLane*18;
      }
      lane=laneEnds.length;
    }else{
      const add=(a,b)=>{if(a!==b&&!a.next.has(b)){a.next.add(b);b.degree++;}};
      const inside=(x,a)=>x>=a.lo&&x<=a.hi;
      for(const a of active)for(const b of active)if(a!==b){if(inside(a.x,b))add(a,b);if(a.kids.some(p=>inside(p.x,b)))add(b,a);}
      const pending=[...active];
      while(pending.length){let i=pending.findIndex(a=>!a.degree);if(i<0)i=pending.reduce((best,a,index)=>(a.hi-a.lo)>(pending[best].hi-pending[best].lo)?index:best,0);const [a]=pending.splice(i,1);a.busY=y+boxH/2+38+lane++*18;for(const b of a.next)b.degree--;}
    }
    y+=boxH+110+Math.max(1,lane)*18;
  }
  const strictlyBetween=(value,start,end)=>value>=Math.min(start,end)-0.0001&&value<=Math.max(start,end)+0.0001;
  const rebuildPaths=()=>{
    checkCancellation();
    updateChildRelationOffsets();
    paths.length=0;unions.length=0;
    const remotePartners=new Map();
    for(const routes of rowRoutes)for(const {f,ps} of routes){
      if(ps.length!==2||ps[0].rank===ps[1].rank&&Math.abs(ps[1].x-ps[0].x-step)<0.01)continue;
      for(const person of ps){
        if(!remotePartners.has(person.id))remotePartners.set(person.id,[]);
        remotePartners.get(person.id).push(f.id);
      }
    }
    for(const families of remotePartners.values())families.sort();
    const remoteAnchorY=(person,familyId)=>{
      const families=remotePartners.get(person.id);
      const slot=families.indexOf(familyId)+1;
      return person.y-boxH/2+6+slot*(boxH/2-12)/(families.length+1);
    };
    for(const routes of rowRoutes)for(const a of routes){
      a.kids=familyChildren(a.f);
      a.lo=Math.min(a.x,...a.kids.map(p=>p.x));
      a.hi=Math.max(a.x,...a.kids.map(p=>p.x));
      const {f,ps,x,kids}=a;let uy=ps[0].y;
      if(ps.length===1)uy+=boxH/2;
      if(ps.length===2){
        const left=ps[0],right=ps[1];
        const startX=left.x+boxW/2,endX=right.x-boxW/2;
        if(left.rank===right.rank&&Math.abs(right.x-left.x-step)<0.01){
          push(f,'partner',[[startX,left.y],[endX,right.y]],{person_ids:[...f.spouses,...f.children]});
        }else{
          // Even an unusual partnership across generations attaches to the
          // facing sides of both cards. Only the middle of its route goes above
          // the cards; the card endpoints must never jump to their top edges.
          uy=Math.min(left.y,right.y)-boxH/2-24;
          // Separate side slots keep this short horizontal lead distinct from
          // a direct link to another partner on the same side.
          const startY=remoteAnchorY(left,f.id),endY=remoteAnchorY(right,f.id);
          const lead=12;
          push(f,'partner',[[startX,startY],[startX+lead,startY],[startX+lead,uy],
            [endX-lead,uy],[endX-lead,endY],[endX,endY]],
            {person_ids:[...f.spouses,...f.children]});
        }
      }
      unions.push({id:f.id,x,y:uy,status:f.status});
      if(kids.length){
        const familyPeople=[...f.spouses,...f.children];
        push(f,'descent',[[x,uy],[x,a.busY]],{person_ids:familyPeople});
        push(f,'bus',[[a.lo,a.busY],[a.hi,a.busY]],{person_ids:familyPeople});
        for(const p of kids)push(f,'child',[[p.x,a.busY],[p.x,p.y-boxH/2]],{child:p.id,person_ids:[...f.spouses,p.id]});
      }
    }
  };
  const crossingPoints=(includeOverlaps=true)=>findPathCrossings(paths,includeOverlaps);
  const familyJunctionPoints=()=>findFamilyPathJunctions(paths);
  // Recalculate the concrete route geometry after a partner-card swap. The
  // abstract ordering score cannot see this change because a couple's
  // midpoint stays fixed, while the child attachment point can move from one
  // partner card to the other.
  const refreshRouteGeometry=()=>{
    checkCancellation();
    for(const routes of rowRoutes)for(const route of routes){
      route.ps=route.f.spouses.map(id=>byId.get(id)).sort((a,b)=>a.x-b.x);
      route.x=route.ps.length?(route.ps[0].x+route.ps.at(-1).x)/2:0;
      route.kids=familyChildren(route.f);
      route.lo=Math.min(route.x,...route.kids.map(p=>p.x));
      route.hi=Math.max(route.x,...route.kids.map(p=>p.x));
      route.next=new Set();
      route.degree=0;
    }
    for(let r=0;r<rowRoutes.length;r++){
      const active=rowRoutes[r].filter(route=>route.kids.length);
      const row=rows[r];
      const rowY=row.length?byId.get(row[0].members[0]).y:90;
      let lane=0;
      if(largeModelForOrdering&&active.length>0){
        const laneEnds=[];
        for(const route of [...active].sort((a,b)=>a.lo-b.lo||a.hi-b.hi)){
          let routeLane=laneEnds.findIndex(end=>end<route.lo);
          if(routeLane<0){routeLane=laneEnds.length;laneEnds.push(route.hi);}
          else laneEnds[routeLane]=route.hi;
          route.busY=rowY+boxH/2+38+routeLane*18;
        }
        lane=laneEnds.length;
      }else{
        const add=(a,b)=>{if(a!==b&&!a.next.has(b)){a.next.add(b);b.degree++;}};
        const inside=(x,a)=>x>=a.lo&&x<=a.hi;
        for(const a of active)for(const b of active)if(a!==b){
          if(inside(a.x,b))add(a,b);
          if(a.kids.some(p=>inside(p.x,b)))add(b,a);
        }
        const pending=[...active];
        while(pending.length){
          let i=pending.findIndex(a=>!a.degree);
          if(i<0)i=pending.reduce((best,a,index)=>(a.hi-a.lo)>(pending[best].hi-pending[best].lo)?index:best,0);
          const [route]=pending.splice(i,1);
          route.busY=rowY+boxH/2+38+lane++*18;
          for(const next of route.next)next.degree--;
        }
      }
    }
  };
  const pathLength=()=>paths.reduce((total,path)=>total+path.points.reduce((length,point,index)=>{
    if(index===0)return length;
    const previous=path.points[index-1];
    return length+Math.abs(point[0]-previous[0])+Math.abs(point[1]-previous[1]);
  },0),0);
  const familyById=new Map(families.map(family=>[family.id,family]));
  const partnershipPairMap=new Map();
  const partnershipYoungestChildRank=new Map();
  for(const family of families)for(let first=0;first<family.spouses.length;first++)
    for(let second=first+1;second<family.spouses.length;second++){
      const pair=[family.spouses[first],family.spouses[second]].sort();
      const pairKey=pair.join('\0');
      partnershipPairMap.set(pairKey,pair);
      const youngestChildRank=Math.max(...family.children.map(id=>group(id).rank),-Infinity);
      partnershipYoungestChildRank.set(pairKey,Math.max(
        partnershipYoungestChildRank.get(pairKey)??-Infinity,youngestChildRank));
    }
  const partnershipPairs=[...partnershipPairMap.values()];
  const ancestorFamilyCache=new Map();
  const ancestorPeopleCache=new Map();
  const ancestorPeopleIds=(personId,trail=new Set())=>{
    if(ancestorPeopleCache.has(personId))return ancestorPeopleCache.get(personId);
    if(trail.has(personId))return new Set();
    const nextTrail=new Set(trail);nextTrail.add(personId);
    const result=new Set([personId]);
    for(const family of parentFamiliesByChild.get(personId)||[])
      for(const parentId of family.spouses)for(const ancestorId of ancestorPeopleIds(parentId,nextTrail))
        result.add(ancestorId);
    ancestorPeopleCache.set(personId,result);
    return result;
  };
  const ancestorFamilyIds=(personId,trail=new Set())=>{
    if(ancestorFamilyCache.has(personId))return ancestorFamilyCache.get(personId);
    if(trail.has(personId))return new Set();
    const nextTrail=new Set(trail);nextTrail.add(personId);
    const result=new Set();
    for(const family of parentFamiliesByChild.get(personId)||[]){
      result.add(family.id);
      for(const parentId of family.spouses)for(const ancestorFamilyId of ancestorFamilyIds(parentId,nextTrail))
        result.add(ancestorFamilyId);
    }
    ancestorFamilyCache.set(personId,result);
    return result;
  };
  // Prioritize position work by a root-outward traversal. Local partnership
  // rules still decide which side each partner's own ancestors occupy.
  const rootTraversalOrder=new Map();
  if(rootId&&byId.has(rootId)){
    const rootParentFamilies=parentFamiliesByChild.get(rootId)||[];
    const primaryFamily=rootParentFamilies.find(family=>family.spouses.length>=2)||rootParentFamilies[0];
    const parents=primaryFamily?.spouses||[];
    const father=parents.find(id=>String(byId.get(id)?.gender||'').toUpperCase()==='M');
    const mother=parents.find(id=>String(byId.get(id)?.gender||'').toUpperCase()==='F');
    const first=father??parents[0],second=mother??parents.find(id=>id!==first);
    let traversalIndex=0;
    const orderPerson=id=>{
      if(id&&byId.has(id)&&!rootTraversalOrder.has(id))rootTraversalOrder.set(id,traversalIndex++);
    };
    const orderedParents=[first,second].filter(Boolean);
    const rootSiblings=[...new Set(rootParentFamilies.flatMap(family=>family.children))]
      .filter(id=>id!==rootId);
    orderPerson(rootId);
    const visited=new Set([rootId]);
    let frontier=[rootId];
    for(let ring=0;ring<nodes.length&&frontier.length;ring++){
      const candidates=new Map();
      const add=(id,priority)=>{
        if(!id||!byId.has(id)||visited.has(id))return;
        const current=candidates.get(id);
        if(!current||priority<current.priority)candidates.set(id,{id,priority});
      };
      for(const personId of frontier){
        for(const family of parentFamiliesByChild.get(personId)||[]){
          for(const parentId of family.spouses){
            const priority=personId===rootId?Math.max(0,orderedParents.indexOf(parentId)):2;
            add(parentId,priority);
          }
          for(const siblingId of family.children)if(siblingId!==personId){
            const priority=personId===rootId?2:3;
            add(siblingId,priority);
          }
        }
        for(const family of families)if(family.spouses.includes(personId)){
          for(const partnerId of family.spouses)if(partnerId!==personId)
            add(partnerId,personId===rootId?3:0);
          for(const childId of family.children)add(childId,personId===rootId?4:1);
        }
      }
      const next=[...candidates.values()].sort((a,b)=>a.priority-b.priority||
        String(a.id).localeCompare(String(b.id))).map(candidate=>candidate.id);
      for(const id of next){visited.add(id);orderPerson(id);}
      frontier=next;
      // Root siblings should be considered before the older ancestor ring;
      // their partners and children are reached in the next outward wave.
      if(ring===0)for(const id of rootSiblings)if(!visited.has(id)){visited.add(id);orderPerson(id);}
    }
  }
  // Keep each partner's ancestral family blocks on the outside of that
  // partner. Shared ancestors are excluded because they cannot belong to
  // either side exclusively.
  const familySideScore=()=>{
    let directViolations=0,directDistance=0,violations=0,distance=0;
    for(const [firstId,secondId] of partnershipPairs){
      const partners=[firstId,secondId].map(id=>byId.get(id)).filter(Boolean).sort((a,b)=>a.x-b.x);
      if(partners.length!==2)continue;
      const [left,right]=partners;
      const leftAncestors=ancestorFamilyIds(left.id),rightAncestors=ancestorFamilyIds(right.id);
      const leftDirect=new Set((parentFamiliesByChild.get(left.id)||[]).map(family=>family.id));
      const rightDirect=new Set((parentFamiliesByChild.get(right.id)||[]).map(family=>family.id));
      for(const familyId of leftAncestors){
        if(rightAncestors.has(familyId))continue;
        const ancestor=familyById.get(familyId);
        const xs=ancestor?.spouses.map(id=>byId.get(id)?.x).filter(Number.isFinite)??[];
        const boundary=left.x-boxW/2;
        const rightEdge=xs.length?Math.max(...xs)+boxW/2:undefined;
        if(rightEdge!==undefined&&rightEdge>boundary+0.001){
          const overflow=rightEdge-boundary;
          violations++;distance+=overflow;
          if(leftDirect.has(familyId)){directViolations++;directDistance+=overflow;}
        }
        const lineage=ancestorPeopleIds(left.id);
        for(const collateralId of ancestor?.children||[])if(!lineage.has(collateralId)){
          const collateral=byId.get(collateralId);
          if(collateral&&collateral.x+boxW/2>boundary+0.001){
            const overflow=collateral.x+boxW/2-boundary;
            violations++;distance+=overflow;
          }
        }
      }
      for(const familyId of rightAncestors){
        if(leftAncestors.has(familyId))continue;
        const ancestor=familyById.get(familyId);
        const xs=ancestor?.spouses.map(id=>byId.get(id)?.x).filter(Number.isFinite)??[];
        const boundary=right.x+boxW/2;
        const leftEdge=xs.length?Math.min(...xs)-boxW/2:undefined;
        if(leftEdge!==undefined&&leftEdge<boundary-0.001){
          const overflow=boundary-leftEdge;
          violations++;distance+=overflow;
          if(rightDirect.has(familyId)){directViolations++;directDistance+=overflow;}
        }
        const lineage=ancestorPeopleIds(right.id);
        for(const collateralId of ancestor?.children||[])if(!lineage.has(collateralId)){
          const collateral=byId.get(collateralId);
          if(collateral&&collateral.x-boxW/2<boundary-0.001){
            const overflow=boundary-(collateral.x-boxW/2);
            violations++;distance+=overflow;
          }
        }
      }
    }
    return {directViolations,directDistance,violations,distance};
  };
  const sideScoreImproved=(next,current)=>next.directViolations<current.directViolations||
    (next.directViolations===current.directViolations&&(next.directDistance<current.directDistance-0.001||
      (Math.abs(next.directDistance-current.directDistance)<0.001&&
        (next.violations<current.violations||
          (next.violations===current.violations&&next.distance<current.distance-0.001)))));
  // Measure the horizontal gap from each parents' block to each distinct
  // child block. This gives family compactness an explicit tie-breaker,
  // instead of relying only on the aggregate routed path length.
  const familyBlockDistance=()=>families.reduce((total,family)=>{
    if(!family.spouses.length||!family.children.length)return total;
    const parentCenter=family.spouses.reduce((sum,id)=>sum+(byId.get(id)?.x??0),0)/family.spouses.length;
    const childGroups=[...new Set(family.children.map(id=>group(id)))];
    for(const childGroup of childGroups){
      const childXs=family.children.filter(id=>group(id)===childGroup)
        .map(id=>byId.get(id)?.x).filter(Number.isFinite);
      if(childXs.length)total+=Math.abs(parentCenter-(Math.min(...childXs)+Math.max(...childXs))/2);
    }
    return total;
  },0);
  // Keep every same-generation sibling set compact, even when partner groups
  // occupy the same row. Pairwise card distance makes a scattered sibling
  // set measurably worse than the same people arranged as one tight block.
  const siblingDistance=()=>families.reduce((total,family)=>{
    const byRank=new Map();
    for(const id of family.children){
      const childGroup=group(id);
      if(!byRank.has(childGroup.rank))byRank.set(childGroup.rank,[]);
      const siblings=byRank.get(childGroup.rank);
      if(!siblings.some(sibling=>sibling.id===id))siblings.push({id,group:childGroup});
    }
    for(const siblings of byRank.values())for(let first=0;first<siblings.length;first++)
      for(let second=first+1;second<siblings.length;second++){
        if(siblings[first].group===siblings[second].group)continue;
        total+=Math.abs((byId.get(siblings[first].id)?.x??0)-(byId.get(siblings[second].id)?.x??0));
      }
    return total;
  },0);
  // Compare layout goals lexicographically: crossings, overlaps, ancestral
  // side violations, side displacement, avoidable family contacts, sibling
  // spacing, parent-to-child block distance, then total route length.
  const globalRouteCost=(crossingLimit=Infinity)=>{
    const crossings=scoreRouteCrossings(paths);
    if(crossings>crossingLimit)return [crossings];
    const side=familySideScore();
    return [crossings,findHorizontalOverlaps(paths).length,
      side.violations,side.distance,countUnexpectedFamilyPathJunctions(paths),
      siblingDistance(),familyBlockDistance(),pathLength()];
  };
  const betterGlobalRouteCost=(candidate,current)=>{
    for(let index=0;index<candidate.length;index++){
      if(Math.abs(candidate[index]-current[index])<0.001)continue;
      return candidate[index]<current[index];
    }
    return false;
  };
  const visibleRouteCost=()=>globalRouteCost();
  rebuildPaths();
  // Concrete partner-orientation sweep. Swap the actual card coordinates as
  // well as the member order, then rebuild all routes. This catches the case
  // where a partner swap moves a child attachment away from a crossing bus.
  let concreteCrossings=globalRouteCost();
  searchOptions.onStage?.('initial-routes');
  const conflictPairs=findConflictingPathPairs(paths);
  const conflictedPaths=new Set(conflictPairs.flat());
  const applyGenerationX=(row,desired,allowNegative=false)=>{
    // Project the requested group positions onto the exact non-overlap
    // constraints. Repeated forward/backward sweeps only propagate a large
    // displacement a few groups per pass, which leaves long generations
    // unable to make room for ancestor-side corrections.
    const blocks=[];
    let offset=0;
    for(let index=0;index<row.length;index++){
      const block={start:index,end:index,mean:desired[index]-offset,count:1};
      blocks.push(block);
      while(blocks.length>1&&blocks.at(-2).mean>blocks.at(-1).mean){
        const right=blocks.pop(),left=blocks.pop();
        const count=left.count+right.count;
        blocks.push({start:left.start,end:right.end,
          mean:(left.mean*left.count+right.mean*right.count)/count,count});
      }
      offset+=row[index].members.length*step;
    }
    const x=Array(row.length);
    offset=0;
    let blockIndex=0;
    for(let index=0;index<row.length;index++){
      while(index>blocks[blockIndex].end)blockIndex++;
      x[index]=blocks[blockIndex].mean+offset;
      offset+=row[index].members.length*step;
    }
    const minimum=allowNegative?0:Math.min(0,...x);
    row.forEach((groupValue,index)=>groupValue.members.forEach((id,memberIndex)=>{
      byId.get(id).x=x[index]-minimum+memberIndex*step;
    }));
  };
  // Direct child-placement repair. Only families whose child path currently
  // participates in a conflict are considered. The complete child block is
  // centered on the parent relationship, then the generation is reflowed on
  // both sides to preserve non-overlap.
  for(const routes of rowRoutes)for(const route of routes){
    const conflictedChildren=route.kids.filter(child=>{
      const childPath=paths.find(path=>path.kind==='child'&&path.family===route.f.id&&path.child===child.id);
      return childPath&&conflictedPaths.has(childPath);
    });
    if(!conflictedChildren.length)continue;
    const childGroups=[...new Set(conflictedChildren.map(child=>group(child.id)))];
    const row=rows[childGroups[0]?.rank];
    if(!row)continue;
    const beforeX=new Map(nodes.map(node=>[node.id,node.x]));
    const desired=row.map(groupValue=>byId.get(groupValue.members[0]).x);
    const ordered=childGroups.slice().sort((a,b)=>row.indexOf(a)-row.indexOf(b));
    const centerSpan=ordered.reduce((sum,groupValue,index)=>sum+
      (index<ordered.length-1?groupValue.members.length*step:(groupValue.members.length-1)*step),0);
    let cursor=route.x-centerSpan/2;
    for(const childGroup of ordered){
      desired[row.indexOf(childGroup)]=cursor;
      cursor+=childGroup.members.length*step;
    }
    applyGenerationX(row,desired);
    refreshRouteGeometry();
    rebuildPaths();
    const candidate=globalRouteCost(concreteCrossings[0]);
    if(betterGlobalRouteCost(candidate,concreteCrossings)){
      concreteCrossings=candidate;
      reordered=true;
    }else{
      for(const [id,x] of beforeX)byId.get(id).x=x;
      refreshRouteGeometry();
      rebuildPaths();
    }
  }
  const concretePartners=[...groups.values()]
    .filter(g=>g.members.length>=2)
    .filter(g=>families.some(f=>f.spouses.some(id=>g.members.includes(id))));
  for(let pass=0;pass<8;pass++){
    let changed=false;
    for(const partnerGroup of concretePartners){
      // Adjacent swaps explore all useful permutations while keeping a
      // multi-partner group intact. The repeated passes allow a partner to
      // move across more than one other partner when that reduces crossings.
      for(let index=0;index<partnerGroup.members.length-1;index++){
        const firstId=partnerGroup.members[index],secondId=partnerGroup.members[index+1];
        const first=byId.get(firstId),second=byId.get(secondId);
        const beforeMembers=partnerGroup.members.slice();
        const beforeFirstX=first.x,beforeSecondX=second.x;
        [partnerGroup.members[index],partnerGroup.members[index+1]]=
          [partnerGroup.members[index+1],partnerGroup.members[index]];
        [first.x,second.x]=[beforeSecondX,beforeFirstX];
        refreshRouteGeometry();
        rebuildPaths();
        const candidate=globalRouteCost(concreteCrossings[0]);
        if(betterGlobalRouteCost(candidate,concreteCrossings)){
          concreteCrossings=candidate;
          changed=true;
          reordered=true;
        }else{
          partnerGroup.members.splice(0,partnerGroup.members.length,...beforeMembers);
          [first.x,second.x]=[beforeFirstX,beforeSecondX];
          refreshRouteGeometry();
          rebuildPaths();
        }
      }
    }
    if(!changed)break;
  }
  // Concrete family/sibling-block sweep. A block is moved as one layout unit
  // so unrelated people cannot be inserted between siblings. Partner groups
  // remain indivisible units inside the block. Unlike the abstract sweep
  // above, every candidate updates the actual card coordinates and routes.
  const applyRowUnits=(row,units)=>{
    const slots=row.flatMap(groupValue=>groupValue.members)
      .map(id=>byId.get(id).x).sort((a,b)=>a-b);
    const orderedGroups=units.flat();
    const orderedIds=orderedGroups.flatMap(groupValue=>groupValue.members);
    row.splice(0,row.length,...orderedGroups);
    orderedIds.forEach((id,index)=>{byId.get(id).x=slots[index];});
  };
  const makeRowUnits=row=>{
    const indexOf=new Map(row.map((groupValue,index)=>[groupValue,index]));
    const units=[];
    let index=0;
    while(index<row.length){
      const current=row[index];
      const block=familyChildBlocks
        .filter(value=>value.length>1&&value.includes(current)&&value.every(groupValue=>groupValue.rank===current.rank))
        .sort((a,b)=>b.length-a.length)
        .find(value=>{
          const indexes=value.map(groupValue=>indexOf.get(groupValue)).sort((a,b)=>a-b);
          return indexes[0]===index&&indexes.every((value,offset)=>value===index+offset);
        });
      const unit=block?row.slice(index,index+block.length):[current];
      units.push(unit);
      index+=unit.length;
    }
    return units;
  };
  const unitPressure=unit=>unit.reduce((pressure,groupValue)=>{
    const ids=new Set(groupValue.members);
    return pressure+families.reduce((score,family)=>score+
      (family.children.some(id=>ids.has(id))?2:0)+
      (family.spouses.some(id=>ids.has(id))?1:0),0);
  },0);
  const tryConcreteUnits=(row,units,replaceUnits,score=()=>globalRouteCost(concreteCrossings[0]))=>{
    const beforeRows=rows.map(currentRow=>currentRow.slice());
    const beforeX=new Map(nodes.map(node=>[node.id,node.x]));
    replaceUnits();
    refreshRouteGeometry();
    rebuildPaths();
    const candidate=score();
    if(betterGlobalRouteCost(candidate,concreteCrossings)){
      concreteCrossings=candidate;
      reordered=true;
      return true;
    }
    rows.forEach((currentRow,index)=>currentRow.splice(0,currentRow.length,...beforeRows[index]));
    for(const [id,x] of beforeX)byId.get(id).x=x;
    refreshRouteGeometry();
    rebuildPaths();
    return false;
  };
  for(let pass=0;pass<(largeModelForOrdering?1:8);pass++){
    let changed=false;
    let candidateBudget=largeModelForOrdering?16:180;
    for(const row of rows){
      if(candidateBudget<=0)break;
      const units=makeRowUnits(row);
      // First try reversing each complete sibling/family block. This handles
      // the common case where the whole child branch belongs on the other
      // side of a neighbouring relationship.
      const reverseIndexes=units.map((unit,index)=>({unit,index}))
        .filter(candidate=>candidate.unit.length>1)
        .sort((a,b)=>unitPressure(b.unit)-unitPressure(a.unit));
      for(const {index:unitIndex} of reverseIndexes){
        if(units[unitIndex].length<2)continue;
        const index=unitIndex;
        if(candidateBudget<=0)break;
        candidateBudget--;
        if(tryConcreteUnits(row,units,()=>{
          units[index]=units[index].slice().reverse();
          applyRowUnits(row,units);
        }))changed=true;
        else units[index]=units[index].slice().reverse();
      }
      // Then test moving complete blocks past neighbouring layout units. This
      // specifically catches a sibling block separated from its family bus
      // by an unrelated person or couple.
      const adjacentIndexes=units.map((unit,index)=>({unit,index}))
        .filter(candidate=>candidate.index<units.length-1&&
          (candidate.unit.length>1||units[candidate.index+1].length>1))
        .sort((a,b)=>Math.max(unitPressure(b.unit),unitPressure(units[b.index+1]))-
          Math.max(unitPressure(a.unit),unitPressure(units[a.index+1])));
      for(const {index:unitIndex} of adjacentIndexes){
        const left=units[unitIndex],right=units[unitIndex+1];
        const first=unitIndex;
        // A swap between two single people is already covered by the
        // barycenter/solver ordering. The expensive concrete sweep is for
        // complete family blocks and their neighbouring units.
        if(left.length===1&&right.length===1)continue;
        if(candidateBudget<=0)break;
        candidateBudget--;
        if(tryConcreteUnits(row,units,()=>{
          units.splice(first,2,right,left);
          applyRowUnits(row,units);
        })){
          changed=true;
        }else{
          // `tryConcreteUnits` restored the row, so restore this local unit
          // list as well before the next candidate.
          units.splice(first,2,left,right);
        }
      }
    }
    if(!changed)break;
  }
  // Block-to-single insertion sweep. A family block can be separated from
  // the person that causes its crossing by several unrelated single cards.
  // Try inserting the block across those single-card units, but never move
  // it through another family/partner block. The global objective keeps only
  // moves that reduce crossings or shorten routes without adding one.
  let insertionBudget=largeModelForOrdering?24:140;
  for(const row of rows){
    if(insertionBudget<=0)break;
    const units=makeRowUnits(row);
    const blockIndexes=units.map((unit,index)=>({unit,index}))
      .filter(candidate=>candidate.unit.length>1)
      .sort((a,b)=>unitPressure(b.unit)-unitPressure(a.unit));
    for(const {index:blockIndex} of blockIndexes){
      if(insertionBudget<=0)break;
      for(let target=0;target<units.length&&insertionBudget>0;target++){
      if(target===blockIndex)continue;
        // The destination itself must be one unrelated person. Other family
        // units may lie between the two positions; they remain indivisible
        // while the candidate is tested and can therefore be moved around as
        // a complete layout unit when that removes a crossing.
        if(units[target].length!==1||units[target][0].members.length!==1)continue;
        insertionBudget--;
        const beforeUnits=units.slice();
        const moved=units.splice(blockIndex,1)[0];
        const destination=target>blockIndex?target-1:target;
        units.splice(destination,0,moved);
        const accepted=tryConcreteUnits(row,units,()=>applyRowUnits(row,units),visibleRouteCost);
        if(!accepted)units.splice(0,units.length,...beforeUnits);
      }
    }
  }
  // Conflict-neighbour sweep. For every person/family block that currently
  // participates in a crossing or collinear collision, test its next and
  // second-next layout units. This is deliberately local: family blocks stay
  // indivisible, while the surrounding order can still be permuted to open a
  // shorter, cleaner route.
  const conflictedPeople=new Set();
  for(const path of conflictedPaths)for(const id of path.person_ids||[])conflictedPeople.add(id);
  const unitHasConflict=unit=>unit.some(groupValue=>groupValue.members.some(id=>conflictedPeople.has(id)));
  const permutations=items=>{
    const results=[];
    const visit=(prefix,remaining)=>{
      if(!remaining.length){
        if(prefix.some((value,index)=>value!==items[index]))results.push(prefix);
        return;
      }
      for(let index=0;index<remaining.length;index++)
        visit([...prefix,remaining[index]],remaining.filter((_,candidate)=>candidate!==index));
    };
    visit([],items);
    return results;
  };
  let neighbourBudget=largeModelForOrdering?180:520;
  for(const row of rows){
    if(neighbourBudget<=0)break;
    const units=makeRowUnits(row);
    for(let start=0;start<units.length&&neighbourBudget>0;start++){
      if(!unitHasConflict(units[start]))continue;
      for(const length of [2,3]){
        if(start+length>units.length||neighbourBudget<=0)continue;
        const original=units.slice(start,start+length);
        for(const candidate of permutations(original)){
          if(neighbourBudget<=0)break;
          neighbourBudget--;
          const beforeUnits=units.slice();
          units.splice(start,length,...candidate);
          const accepted=tryConcreteUnits(row,units,()=>applyRowUnits(row,units));
          if(!accepted)units.splice(0,units.length,...beforeUnits);
        }
      }
    }
  }
  // Relation-directed sweep. Use the actual two paths that collided as the
  // search anchor. If both relations touch units in the same generation,
  // swap those units directly; this tests the direction in which the crossing
  // occurs instead of relying only on a generic neighbouring permutation.
  const pathTouchesUnit=(path,unit)=>{
    const people=new Set(path.person_ids||[]);
    return unit.some(groupValue=>groupValue.members.some(id=>people.has(id)));
  };
  let relationBudget=largeModelForOrdering?240:700;
  for(const [firstPath,secondPath] of conflictPairs){
    if(relationBudget<=0)break;
    for(const row of rows){
      if(relationBudget<=0)break;
      const units=makeRowUnits(row);
      const firstIndexes=units.map((unit,index)=>pathTouchesUnit(firstPath,unit)?index:-1).filter(index=>index>=0);
      const secondIndexes=units.map((unit,index)=>pathTouchesUnit(secondPath,unit)?index:-1).filter(index=>index>=0);
      for(const firstIndex of firstIndexes){
        for(const secondIndex of secondIndexes){
          if(firstIndex===secondIndex||relationBudget<=0)continue;
          relationBudget--;
          const beforeUnits=units.slice();
          [units[firstIndex],units[secondIndex]]=[units[secondIndex],units[firstIndex]];
          const accepted=tryConcreteUnits(row,units,()=>applyRowUnits(row,units));
          if(!accepted)units.splice(0,units.length,...beforeUnits);
        }
      }
    }
  }
  // Sibling-order sweep. A crossing can be caused by the internal order of a
  // sibling block, even when the block itself is already on the correct side
  // of the generation. For every conflicted family, test every sibling pair
  // while keeping the complete sibling block contiguous.
  const assignRowSlots=row=>{
    const slots=row.flatMap(groupValue=>groupValue.members)
      .map(id=>byId.get(id).x).sort((a,b)=>a-b);
    row.flatMap(groupValue=>groupValue.members)
      .forEach((id,index)=>{byId.get(id).x=slots[index];});
  };
  let siblingBudget=largeModelForOrdering?320:900;
  for(const family of families){
    if(siblingBudget<=0)break;
    const siblingGroups=[...new Set(family.children.map(id=>group(id)))];
    if(siblingGroups.length<2||!siblingGroups.some(groupValue=>
      groupValue.members.some(id=>conflictedPeople.has(id))))continue;
    const row=rows[siblingGroups[0].rank];
    if(!row||siblingGroups.some(groupValue=>!row.includes(groupValue)))continue;
    const indexes=siblingGroups.map(groupValue=>row.indexOf(groupValue)).sort((a,b)=>a-b);
    if(!indexes.every((value,index)=>value===indexes[0]+index))continue;
    for(let firstIndex=0;firstIndex<siblingGroups.length&&siblingBudget>0;firstIndex++){
      for(let secondIndex=firstIndex+1;secondIndex<siblingGroups.length&&siblingBudget>0;secondIndex++){
        siblingBudget--;
        const beforeRows=rows.map(currentRow=>currentRow.slice());
        const beforeX=new Map(nodes.map(node=>[node.id,node.x]));
        const rowFirst=indexes[firstIndex],rowSecond=indexes[secondIndex];
        [row[rowFirst],row[rowSecond]]=[row[rowSecond],row[rowFirst]];
        assignRowSlots(row);
        refreshRouteGeometry();
        rebuildPaths();
        const candidate=globalRouteCost(concreteCrossings[0]);
        if(betterGlobalRouteCost(candidate,concreteCrossings)){
          concreteCrossings=candidate;
          reordered=true;
        }else{
          rows.forEach((currentRow,index)=>currentRow.splice(0,currentRow.length,...beforeRows[index]));
          for(const [id,x] of beforeX)byId.get(id).x=x;
          refreshRouteGeometry();
          rebuildPaths();
        }
      }
    }
  }
  // 2-opt block sweep. A single adjacent swap cannot fix an interval whose
  // whole branch is reversed. Reverse short runs of complete layout units,
  // prioritising runs that contain highly connected sibling blocks.
  let segmentBudget=largeModelForOrdering?12:120;
  for(const row of rows){
    if(segmentBudget<=0)break;
    const units=makeRowUnits(row);
    const candidates=[];
    for(let start=0;start<units.length;start++){
      if(units[start].length===1&&
        !units.slice(start,start+4).some(unit=>unit.length>1))continue;
      for(let end=start+1;end<Math.min(units.length,start+5);end++){
        const segment=units.slice(start,end+1);
        if(!segment.some(unit=>unit.length>1))continue;
        candidates.push({start,end,pressure:segment.reduce((sum,unit)=>sum+unitPressure(unit),0)});
      }
    }
    candidates.sort((a,b)=>b.pressure-a.pressure);
    for(const candidate of candidates){
      if(segmentBudget<=0)break;
      const {start,end}=candidate;
      segmentBudget--;
      if(!tryConcreteUnits(row,units,()=>{
        units.splice(start,end-start+1,...units.slice(start,end+1).reverse());
        applyRowUnits(row,units);
      }))units.splice(start,end-start+1,...units.slice(start,end+1).reverse());
    }
  }
  // Global generation mirror. Local block changes can get stuck in a local
  // minimum when an entire generation is ordered from the wrong side. Try a
  // complete reversal once per generation while preserving every block.
  for(const row of rows){
    const units=makeRowUnits(row);
    if(units.length<2)continue;
    const before=units.map(unit=>unit.slice());
    if(!tryConcreteUnits(row,units,()=>{
      units.splice(0,units.length,...before.slice().reverse());
      applyRowUnits(row,units);
    })){
      units.splice(0,units.length,...before);
    }
  }
  // Route-lane sweep. Even with a good person order, two family buses can be
  // stacked in the wrong vertical order. Test neighbouring lanes against the
  // real SVG crossings; this is independent from card ordering and catches
  // crossings caused only by horizontal bus routing.
  for(let pass=0;pass<(largeModelForOrdering?2:6);pass++){
    let changed=false;
    let laneBudget=largeModelForOrdering?10:80;
    for(const routes of rowRoutes){
      const active=routes.filter(route=>route.kids.length).sort((a,b)=>a.busY-b.busY);
      for(let index=0;index<active.length-1&&laneBudget>0;index++){
        const first=active[index],second=active[index+1];
        const firstY=first.busY,secondY=second.busY;
        [first.busY,second.busY]=[secondY,firstY];
        rebuildPaths();
        const candidate=globalRouteCost();
        laneBudget--;
        if(betterGlobalRouteCost(candidate,concreteCrossings)){
          concreteCrossings=candidate;
          changed=true;
          reordered=true;
        }else{
          [first.busY,second.busY]=[firstY,secondY];
          rebuildPaths();
        }
      }
      if(laneBudget<=0)break;
    }
    if(!changed)break;
  }
  // Repeatedly target the conflicts that remain after all earlier sweeps.
  // Rebuild the conflict-pair list at the start of every round, then test
  // direct swaps and moves across up to two neighbouring layout units on
  // either side of each involved family/person block. The lexicographic
  // score rejects every move that adds a crossing and prefers shorter paths
  // whenever the crossing count stays unchanged.
  const collectCurrentConflictPairs=()=>findConflictingPathPairs(paths);
  for(let round=0;round<6;round++){
    const currentConflicts=collectCurrentConflictPairs();
    if(!currentConflicts.length)break;
    let changed=false;
    let searchBudget=largeModelForOrdering?700:1400;
    let blockMoveBudget=largeModelForOrdering?360:720;
    const orderedConflicts=currentConflicts.slice(round%currentConflicts.length)
      .concat(currentConflicts.slice(0,round%currentConflicts.length));
    for(const [firstPath,secondPath] of orderedConflicts){
      if(searchBudget<=0)break;
      let pairSwapBudget=4,pairInsertionBudget=4,pairPermutationBudget=4;
      for(const row of rows){
        if(searchBudget<=0||(!pairSwapBudget&&!pairInsertionBudget&&!pairPermutationBudget))break;
        const units=makeRowUnits(row);
        const firstIndexes=new Set(),secondIndexes=new Set();
        units.forEach((unit,index)=>{
          if(pathTouchesUnit(firstPath,unit))firstIndexes.add(index);
          if(pathTouchesUnit(secondPath,unit))secondIndexes.add(index);
        });
        const nearby=indexes=>{
          const result=new Set();
          for(const index of indexes)for(let offset=-2;offset<=2;offset++)
            if(index+offset>=0&&index+offset<units.length)result.add(index+offset);
          return result;
        };
        const firstNearby=nearby(firstIndexes),secondNearby=nearby(secondIndexes);
        const candidates=new Set();
        for(const firstIndex of firstNearby)for(const secondIndex of secondNearby)
          if(firstIndex!==secondIndex)candidates.add(`${Math.min(firstIndex,secondIndex)}:${Math.max(firstIndex,secondIndex)}`);
        for(const candidate of candidates){
          if(searchBudget<=0||pairSwapBudget<=0)break;
          searchBudget--;
          pairSwapBudget--;
          const [firstIndex,secondIndex]=candidate.split(':').map(Number);
          const beforeUnits=units.slice();
          [units[firstIndex],units[secondIndex]]=[units[secondIndex],units[firstIndex]];
          if(tryConcreteUnits(row,units,()=>applyRowUnits(row,units)))changed=true;
          else units.splice(0,units.length,...beforeUnits);
        }
        // Also try moving either relation's complete layout unit directly
        // beside the other relation's unit, even when they are many cards
        // apart in the generation. A remote insertion can resolve a crossing
        // that no local window permutation can reach.
        const insertionCandidates=[];
        for(const source of firstIndexes)for(const target of secondIndexes)
          if(source!==target)insertionCandidates.push([units[source],units[target]]);
        for(const source of secondIndexes)for(const target of firstIndexes)
          if(source!==target)insertionCandidates.push([units[source],units[target]]);
        for(const [sourceUnit,targetUnit] of insertionCandidates){
          if(blockMoveBudget<=0||pairInsertionBudget<=0)break;
          for(const afterTarget of [false,true]){
            if(blockMoveBudget<=0||pairInsertionBudget<=0)break;
            const sourceIndex=units.indexOf(sourceUnit),targetIndex=units.indexOf(targetUnit);
            if(sourceIndex<0||targetIndex<0||sourceIndex===targetIndex)continue;
            blockMoveBudget--;
            pairInsertionBudget--;
            const beforeUnits=units.slice();
            units.splice(sourceIndex,1);
            const insertionIndex=units.indexOf(targetUnit)+(afterTarget?1:0);
            units.splice(insertionIndex,0,sourceUnit);
            if(tryConcreteUnits(row,units,()=>applyRowUnits(row,units)))changed=true;
            else units.splice(0,units.length,...beforeUnits);
          }
        }
        // Test coordinated permutations of three and four neighbouring
        // units around each involved block. A joint move can remove a
        // crossing even when either constituent swap alone would add one.
        const starts=new Set();
        for(const index of firstNearby)for(let offset=-2;offset<=2;offset++)
          if(index+offset>=0&&index+offset<units.length)starts.add(index+offset);
        for(const length of [3,4])for(const start of starts){
          if(start+length>units.length||searchBudget<=0||pairPermutationBudget<=0)continue;
          const end=start+length;
          if(![...firstNearby].some(index=>index>=start&&index<end)||
            ![...secondNearby].some(index=>index>=start&&index<end))continue;
          const original=units.slice(start,start+length);
          for(const order of permutations(original)){
            if(searchBudget<=0||pairPermutationBudget<=0)break;
            searchBudget--;
            pairPermutationBudget--;
            const beforeUnits=units.slice();
            units.splice(start,length,...order);
            if(tryConcreteUnits(row,units,()=>applyRowUnits(row,units)))changed=true;
            else units.splice(0,units.length,...beforeUnits);
          }
        }
      }
    }
    if(!changed)break;
  }
  // Strict greedy sweeps cannot cross a short-lived crossing plateau. Search
  // the cheaper abstract edge-ordering landscape with deterministic annealing,
  // then evaluate actual SVG geometry only when a new abstract best is found.
  // The saved result is always the best real layout, never a worse annealing
  // intermediate. Partner groups stay together; sibling blocks may split only
  // if the actual crossing-first score improves.
  searchOptions.onStage?.('before-anneal');
  if(nodes.length>=300){
    let randomState=searchOptions.annealSeed??0x6d2b79f5;
    const random=()=>{
      randomState^=randomState<<13;
      randomState^=randomState>>>17;
      randomState^=randomState<<5;
      return (randomState>>>0)/4294967296;
    };
    // Membership/ranks are fixed throughout annealing. Keep two coordinate
    // frames so rejected proposals cannot mutate the accepted score's input.
    const abstractFamilies=[];
    for(const family of families)if(family.spouses.length){
      const parentGroup=group(family.spouses[0]),spouses=family.spouses.map(id=>byId.get(id));
      const children=[];
      for(const childId of family.children){
        const childGroup=group(childId),child=byId.get(childId);
        if(parentGroup===childGroup||childGroup.rank!==parentGroup.rank+1||!child)continue;
        children.push({childGroup,child});
      }
      abstractFamilies.push({family,parentGroup,spouses,children});
    }
    const makeAbstractFrame=()=>abstractFamilies.flatMap(({family,parentGroup,children})=>children.map(({childGroup})=>
      ({family:family.id,parentGroup,childGroup,parentX:0,childX:0,rank:parentGroup.rank})));
    const updateAbstractFrame=edges=>{
      let index=0;
      for(const {family,spouses,children} of abstractFamilies){
        const parentX=spouses.reduce((sum,person)=>sum+(person?.x??0),0)/spouses.length;
        for(const {child} of children){
          edges[index].parentX=parentX;
          edges[index].childX=childAnchorX(family,child);
          index++;
        }
      }
      return edges;
    };
    let currentAbstractEdges=updateAbstractFrame(makeAbstractFrame());
    let proposalAbstractEdges=makeAbstractFrame();
    const abstractCrossings=()=>scoreAbstractCrossings(currentAbstractEdges);
    const abstractCrossingsTouching=focusGroups=>scoreAbstractCrossings(currentAbstractEdges,focusGroups);
    // Only one row's indexes change per proposal. Gap scores are integer sums;
    // updating that row's blocks preserves the original score exactly.
    const positions=new Map();
    const blocksByRank=new Map();
    const gapContributions=familyChildBlocks.map(()=>0);
    for(let index=0;index<familyChildBlocks.length;index++)for(const rank of new Set(familyChildBlocks[index].map(groupValue=>groupValue.rank))){
      if(!blocksByRank.has(rank))blocksByRank.set(rank,[]);
      blocksByRank.get(rank).push(index);
    }
    let gapPenalty=0;
    const siblingGapPenalty=(changedRow=null)=>{
      const changedBlocks=changedRow?blocksByRank.get(changedRow[0]?.rank)||[]:familyChildBlocks.map((_,index)=>index);
      for(const row of changedRow?[changedRow]:rows)row.forEach((groupValue,index)=>positions.set(groupValue,index));
      for(const index of changedBlocks){
        const indexes=familyChildBlocks[index].map(groupValue=>positions.get(groupValue)).filter(Number.isFinite);
        const next=indexes.length>1?Math.max(...indexes)-Math.min(...indexes)+1-indexes.length:0;
        gapPenalty+=next-gapContributions[index];
        gapContributions[index]=next;
      }
      return gapPenalty;
    };
    const energy=(routeCrossings,abstractCrossings,gaps,length)=>
      routeCrossings*500+abstractCrossings*10+gaps*2+length*0.001;
    let currentAbstract=abstractCrossings();
    let currentRouteCrossings=concreteCrossings[0];
    let currentEnergy=energy(currentRouteCrossings,currentAbstract,siblingGapPenalty(),pathLength());
    let bestCost=globalRouteCost();
    let bestRows=rows.map(row=>row.slice());
    const originalBestCost=bestCost;
    let conflictPeople=new Set();
    // Membership and generation ranks stay fixed throughout row-order search.
    const affectedFamiliesByRank=new Map();
    for(const family of families)if(family.spouses.length){
      for(const rank of new Set([...family.spouses,...family.children].map(id=>group(id).rank))){
        if(!affectedFamiliesByRank.has(rank))affectedFamiliesByRank.set(rank,new Set());
        affectedFamiliesByRank.get(rank).add(family.id);
      }
    }
    const attempts=searchOptions.annealAttempts??90000;
    const annealCycle=searchOptions.annealCycle??400;
    const peakTemperature=searchOptions.annealPeakTemperature??240;
    const floorTemperature=searchOptions.annealFloorTemperature??12;
    for(let iteration=0;iteration<attempts&&bestCost[0]>10;iteration++){
      if(iteration%50===0){
        conflictPeople=new Set();
        for(const [first,second] of findConflictingPathPairs(paths))
          for(const path of [first,second])for(const id of path.person_ids||[])conflictPeople.add(id);
      }
      const candidates=[];
      for(const row of rows){
        const units=row.map(groupValue=>[groupValue]);
        if(units.length<2)continue;
        const pressured=units.map((unit,index)=>({unit,index})).filter(({unit})=>
          unit.some(groupValue=>groupValue.members.some(id=>conflictPeople.has(id))));
        if(pressured.length)candidates.push({row,units,pressured});
      }
      if(!candidates.length)break;
      const selected=candidates[Math.floor(random()*candidates.length)];
      const {row,units,pressured}=selected;
      const from=pressured[Math.floor(random()*pressured.length)].index;
      let to=Math.floor(random()*units.length);
      if(to===from)to=(to+1+Math.floor(random()*(units.length-1)))%units.length;
      const beforeRow=row.slice();
      const rowIds=row.flatMap(groupValue=>groupValue.members);
      const movedGroups=new Set(row);
      const beforeX=new Map(rowIds.map(id=>[id,byId.get(id).x]));
      const oldAffectedAbstract=abstractCrossingsTouching(movedGroups);
      const movedRank=row[0]?.rank;
      const affectedFamilyIds=new Set(affectedFamiliesByRank.get(movedRank)||[]);
      // Re-ranking one card row can recolor the interval lanes of every
      // family route whose parent or child row touches it. Include those
      // families even when none of their own cards moved, since their busY
      // may change during refreshRouteGeometry().
      for(const route of rowRoutes[movedRank]||[])affectedFamilyIds.add(route.f.id);
      for(const route of rowRoutes[movedRank-1]||[])affectedFamilyIds.add(route.f.id);
      const oldAffectedRoute=scoreRouteCrossings(paths,paths.filter(path=>affectedFamilyIds.has(path.family)));
      if(random()<0.5){
        [units[from],units[to]]=[units[to],units[from]];
      }else{
        const [moved]=units.splice(from,1);
        units.splice(to,0,moved);
      }
      applyRowUnits(row,units);
      refreshRouteGeometry();
      rebuildPaths();
      const nextAbstractEdges=updateAbstractFrame(proposalAbstractEdges);
      const candidateAbstract=currentAbstract- oldAffectedAbstract+
        scoreAbstractCrossings(nextAbstractEdges,movedGroups);
      const affectedPaths=paths.filter(path=>affectedFamilyIds.has(path.family));
      const candidateRouteCrossings=currentRouteCrossings-oldAffectedRoute+
        scoreRouteCrossings(paths,affectedPaths);
      const candidateEnergy=energy(candidateRouteCrossings,candidateAbstract,siblingGapPenalty(row),pathLength());
      // The abstract edge score misses some visible bus/stem contacts. Score
      // the rendered orthogonal paths on every proposal, and only run the
      // heavier family-side/length comparison when the crossing count can
      // improve (or on occasional equal-count samples).
      if(candidateRouteCrossings<=bestCost[0]&&
        (candidateRouteCrossings<bestCost[0]||iteration%32===0)){
        const candidate=globalRouteCost(bestCost[0]);
        if(betterGlobalRouteCost(candidate,bestCost)){
          bestCost=candidate;
          bestRows=rows.map(currentRow=>currentRow.slice());
        }
      }
      const phase=iteration%annealCycle;
      const temperature=peakTemperature*(1-phase/annealCycle)+floorTemperature;
      const delta=candidateEnergy-currentEnergy;
      if(delta<=0||random()<Math.exp(-delta/temperature)){
        currentAbstract=candidateAbstract;
        proposalAbstractEdges=currentAbstractEdges;
        currentAbstractEdges=nextAbstractEdges;
        currentRouteCrossings=candidateRouteCrossings;
        currentEnergy=candidateEnergy;
      }else{
        row.splice(0,row.length,...beforeRow);
        for(const [id,x] of beforeX)byId.get(id).x=x;
        siblingGapPenalty(row);
        refreshRouteGeometry();
        rebuildPaths();
      }
    }
    rows.forEach((row,index)=>applyRowUnits(row,bestRows[index]));
    refreshRouteGeometry();
    rebuildPaths();
    concreteCrossings=globalRouteCost();
    if(betterGlobalRouteCost(bestCost,originalBestCost))reordered=true;
  }
  // If a crossing involves siblings, the block-level sweep above cannot move
  // one child past a neighbour without moving all siblings. Exhaustively test
  // inserting the involved child-group beside groups touched by the other
  // crossing route. The exception is accepted only when the real global score
  // improves, so unrelated sibling blocks remain compact by default.
  if(nodes.length>=300){
    const belongsToSiblingBlock=new Set(familyChildBlocks.filter(block=>block.length>1).flat());
    for(let round=0;round<12&&concreteCrossings[0]>10;round++){
      let accepted=false;
      const conflictPairsNow=findConflictingPathPairs(paths);
      search: for(const [firstPath,secondPath] of conflictPairsNow){
        for(const row of rows){
          const units=row.map(groupValue=>[groupValue]);
          const indexesFor=path=>new Set(units.map((unit,index)=>
            pathTouchesUnit(path,unit)?index:-1).filter(index=>index>=0));
          for(const [sourcePath,targetPath] of [[firstPath,secondPath],[secondPath,firstPath]]){
            const targetIndexes=indexesFor(targetPath);
            const sourceIndexes=[...indexesFor(sourcePath)].filter(index=>
              belongsToSiblingBlock.has(row[index]));
            for(const sourceIndex of sourceIndexes)for(const targetIndex of targetIndexes){
              if(sourceIndex===targetIndex)continue;
              const rowBefore=row.slice();
              const rowIds=row.flatMap(groupValue=>groupValue.members);
              const xBefore=new Map(rowIds.map(id=>[id,byId.get(id).x]));
              const moved=units.splice(sourceIndex,1)[0];
              const adjustedTarget=targetIndex-(sourceIndex<targetIndex?1:0);
              for(const afterTarget of [false,true]){
                if(afterTarget&&adjustedTarget+1>=units.length+1)continue;
                const insertion=adjustedTarget+(afterTarget?1:0);
                units.splice(insertion,0,moved);
                applyRowUnits(row,units);
                refreshRouteGeometry();
                rebuildPaths();
                const candidate=globalRouteCost(concreteCrossings[0]);
                if(betterGlobalRouteCost(candidate,concreteCrossings)){
                  concreteCrossings=candidate;
                  reordered=true;
                  accepted=true;
                  break search;
                }
                units.splice(insertion,1);
                row.splice(0,row.length,...rowBefore);
                for(const [id,x] of xBefore)byId.get(id).x=x;
                refreshRouteGeometry();
                rebuildPaths();
              }
              units.splice(sourceIndex,0,moved);
            }
          }
        }
      }
      if(!accepted)break;
    }
  }
  // Final local family-centering pass. Earlier row-order and crossing sweeps
  // can move an otherwise clean sibling block away from its parents even
  // when no crossing requires the offset. Re-center one family block at a
  // time, retaining the move only when it adds no crossings/contacts and
  // does not make any other eligible family block less centered.
  const familyBlockOffsets=()=>{
    const offsets=new Map();
    const relationCount=new Map();
    for(const family of families)for(const childId of family.children)
      relationCount.set(childId,(relationCount.get(childId)||0)+1);
    for(const family of families){
      if(!family.spouses.length)continue;
      const childIdsByRank=new Map();
      for(const childId of family.children){
        if((relationCount.get(childId)||0)>1)continue;
        const childGroup=group(childId);
        if(!childIdsByRank.has(childGroup.rank))childIdsByRank.set(childGroup.rank,[]);
        childIdsByRank.get(childGroup.rank).push(childId);
      }
      const parentCenter=family.spouses.reduce((sum,id)=>sum+(byId.get(id)?.x??0),0)/family.spouses.length;
      for(const [rank,childIds] of childIdsByRank){
        const childXs=childIds.map(id=>byId.get(id)?.x).filter(Number.isFinite);
        if(!childXs.length)continue;
        offsets.set(`${family.id}:${rank}`,Math.abs(parentCenter-(Math.min(...childXs)+Math.max(...childXs))/2));
      }
    }
    return offsets;
  };
  const canKeepFamilyCentering=(before,after,targetKey)=>{
    if((after.get(targetKey)??Infinity)>=(before.get(targetKey)??Infinity)-0.001)return false;
    for(const [key,offset] of after)if(offset>(before.get(key)??offset)+0.001)return false;
    return true;
  };
  const tryFamilyCenterMove=({row,desired,targetKey,beforeOffsets,beforeScore,beforeX,protectOtherFamilies})=>{
    const beforeSide=familySideScore();
    const minimum=Math.min(...desired);
    if(minimum<0){
      const shift=-minimum;
      for(const node of nodes)node.x+=shift;
      for(let index=0;index<desired.length;index++)desired[index]+=shift;
      refreshRouteGeometry();
      rebuildPaths();
    }
    applyGenerationX(row,desired);
    refreshRouteGeometry();
    rebuildPaths();
    const afterScore=routeScore(paths,scoreRouteCrossings,beforeScore.crossings);
    const afterSide=familySideScore();
    const afterOffsets=familyBlockOffsets();
    const centered=protectOtherFamilies
      ?canKeepFamilyCentering(beforeOffsets,afterOffsets,targetKey)
      :(afterOffsets.get(targetKey)??Infinity)<(beforeOffsets.get(targetKey)??Infinity)-0.001;
    if(afterScore.crossings<=beforeScore.crossings&&
      afterScore.overlaps<=beforeScore.overlaps&&
      afterScore.familyJunctions<=beforeScore.familyJunctions&&centered){
      if(afterSide.violations>beforeSide.violations){
        for(const [id,x] of beforeX)byId.get(id).x=x;
        refreshRouteGeometry();
        rebuildPaths();
        return false;
      }
      concreteCrossings=globalRouteCost();
      reordered=true;
      return true;
    }
    for(const [id,x] of beforeX)byId.get(id).x=x;
    refreshRouteGeometry();
    rebuildPaths();
    return false;
  };
  for(let pass=0;pass<3;pass++){
    let centeredAny=false;
    const familyBlocks=[];
    const relationCount=new Map();
    for(const family of families)for(const childId of family.children)
      relationCount.set(childId,(relationCount.get(childId)||0)+1);
    for(const family of families){
      if(!family.spouses.length)continue;
      const childIdsByRank=new Map();
      for(const childId of family.children){
        if((relationCount.get(childId)||0)>1)continue;
        const childGroup=group(childId);
        if(!childIdsByRank.has(childGroup.rank))childIdsByRank.set(childGroup.rank,[]);
        childIdsByRank.get(childGroup.rank).push(childGroup);
      }
      for(const [rank,childGroupsValue] of childIdsByRank){
        const row=rows[rank];
        if(!row)continue;
        const childGroups=[...new Set(childGroupsValue)].sort((a,b)=>row.indexOf(a)-row.indexOf(b));
        if(!childGroups.length)continue;
        familyBlocks.push({family,rank,row,childGroups});
      }
    }
    familyBlocks.sort((a,b)=>{
      const offset=familyBlockOffsets();
      return (offset.get(`${b.family.id}:${b.rank}`)||0)-(offset.get(`${a.family.id}:${a.rank}`)||0);
    });
    for(const {family,rank,row,childGroups} of familyBlocks){
      const targetKey=`${family.id}:${rank}`;
      const beforeOffsets=familyBlockOffsets();
      const beforeOffset=beforeOffsets.get(targetKey);
      if(beforeOffset===undefined||beforeOffset<1)continue;
      const beforeScore=routeScore(paths,scoreRouteCrossings);
      const beforeX=new Map(nodes.map(node=>[node.id,node.x]));

      // Prefer moving the parents' complete partner/sibling unit toward the
      // children. This keeps the already compact child block in place and is
      // especially helpful when nearby families leave little room below it.
      const parentGroup=group(family.spouses[0]);
      const parentRow=rows[parentGroup.rank];
      if(parentRow){
        const parentUnits=makeRowUnits(parentRow);
        const parentUnit=parentUnits.find(unit=>unit.includes(parentGroup))||[parentGroup];
        const unitGroups=parentUnit.slice().sort((a,b)=>parentRow.indexOf(a)-parentRow.indexOf(b));
        const childIds=family.children.filter(id=>group(id).rank===rank);
        const childXs=childIds.map(id=>byId.get(id)?.x).filter(Number.isFinite);
        if(childXs.length){
          const childCenter=(Math.min(...childXs)+Math.max(...childXs))/2;
          const centerSpan=unitGroups.reduce((sum,groupValue,index)=>sum+
            (index<unitGroups.length-1?groupValue.members.length*step:(groupValue.members.length-1)*step),0);
          const desired=parentRow.map(groupValue=>byId.get(groupValue.members[0]).x);
          let cursor=childCenter-centerSpan/2;
          for(const groupValue of unitGroups){
            const index=parentRow.indexOf(groupValue);
            if(index<0)continue;
            desired[index]=cursor;
            cursor+=groupValue.members.length*step;
          }
          if(tryFamilyCenterMove({row:parentRow,desired,targetKey,beforeOffsets,beforeScore,beforeX,
            protectOtherFamilies:false})){
            centeredAny=true;
            continue;
          }
        }
      }

      const childBeforeX=new Map(nodes.map(node=>[node.id,node.x]));
      const childBeforeScore=routeScore(paths,scoreRouteCrossings);
      const childBeforeOffsets=familyBlockOffsets();
      const desired=row.map(groupValue=>byId.get(groupValue.members[0]).x);
      const centerSpan=childGroups.reduce((sum,groupValue,index)=>sum+
        (index<childGroups.length-1?groupValue.members.length*step:(groupValue.members.length-1)*step),0);
      const parentCenter=family.spouses.reduce((sum,id)=>sum+(byId.get(id)?.x??0),0)/family.spouses.length;
      let cursor=parentCenter-centerSpan/2;
      // Make room by translating the entire canvas when centering would put
      // the family block left of the origin. Shifting only the child row
      // would silently undo the requested parent/children alignment.
      if(cursor<0){
        const shift=-cursor;
        for(const node of nodes)node.x+=shift;
        refreshRouteGeometry();
        rebuildPaths();
        cursor+=shift;
      }
      for(const childGroup of childGroups){
        const index=row.indexOf(childGroup);
        if(index<0)continue;
        desired[index]=cursor;
        cursor+=childGroup.members.length*step;
      }
      if(tryFamilyCenterMove({row,desired,targetKey,beforeOffsets:childBeforeOffsets,
        beforeScore:childBeforeScore,beforeX:childBeforeX,protectOtherFamilies:true})){
        centeredAny=true;
      }
    }
    if(!centeredAny)break;
  }
  // Keep each partner's ancestor-family blocks on that partner's outer side:
  // ancestors of the left partner are pulled left, and ancestors of the
  // right partner are pulled right. Move the complete sibling/partner unit;
  // preserve card spacing, while allowing a small crossing trade if that is
  // required to keep an entire ancestral family block on its partner's side.
  // Nested partner/ancestor constraints propagate one generation per sweep.
  // Give deep trees extra passes to carry side placement through older
  // generations, while retaining a bounded cost on large GEDs.
  searchOptions.onStage?.('family-centered');
  const sidePassLimit=searchOptions.ancestorPolishPasses??Math.min(32,Math.max(4,rows.length*3));
  for(let pass=0;pass<sidePassLimit;pass++){
    let movedAny=false;
    const sideMoveMap=new Map();
    for(const [firstId,secondId] of partnershipPairs){
      const partners=[firstId,secondId].map(id=>byId.get(id)).filter(Boolean).sort((a,b)=>a.x-b.x);
      if(partners.length!==2)continue;
      const [left,right]=partners;
      const pairKey=[left.id,right.id].sort().join('\0');
      const youngestRank=partnershipYoungestChildRank.get(pairKey)??Math.max(group(left.id).rank,group(right.id).rank);
      const leftAncestors=ancestorFamilyIds(left.id),rightAncestors=ancestorFamilyIds(right.id);
      for(const familyId of leftAncestors)if(!rightAncestors.has(familyId))
        sideMoveMap.set(`${familyId}\0${left.id}\0${right.id}\0-1`,{
          familyId,anchorId:left.id,otherId:right.id,side:-1,youngestRank,
          ...(rootId&&byId.has(rootId)?{rootConstrained:true,
            rootDistance:Math.max(0,group(left.id).rank-Math.max(...(familyById.get(familyId)?.spouses||[])
              .filter(id=>byId.has(id)).map(id=>group(id).rank),-Infinity))}:{}),
          rootOrder:Math.min(rootTraversalOrder.get(left.id)??Infinity,rootTraversalOrder.get(right.id)??Infinity),
          anchorRank:group(left.id).rank,ancestorRank:Math.max(...(familyById.get(familyId)?.spouses||[])
            .filter(id=>byId.has(id)).map(id=>group(id).rank),-Infinity),
        });
      for(const familyId of leftAncestors)if(!rightAncestors.has(familyId)){
        const ancestor=familyById.get(familyId);
        const lineage=ancestorPeopleIds(left.id);
        const lineageChildren=(ancestor?.children||[]).filter(id=>lineage.has(id));
        const partnerBlockIds=[...new Set(lineageChildren.flatMap(lineageId=>
          families.filter(family=>family.spouses.includes(lineageId)).flatMap(family=>family.spouses)))];
        for(const collateralPersonId of ancestor?.children||[])if(!lineage.has(collateralPersonId)&&
          (byId.get(collateralPersonId)?.x??-Infinity)+boxW/2>left.x-boxW/2+0.001)
          sideMoveMap.set(`${familyId}\0collateral\0${collateralPersonId}\0${left.id}\0-1`,{
            familyId,collateralPersonId,partnerBlockIds,anchorId:left.id,otherId:right.id,side:-1,youngestRank,
            rootOrder:Math.min(rootTraversalOrder.get(left.id)??Infinity,rootTraversalOrder.get(right.id)??Infinity),
            rootConstrained:Boolean(rootId&&byId.has(rootId)),anchorRank:group(left.id).rank,
            ancestorRank:group(collateralPersonId).rank,
            rootDistance:Math.max(0,group(left.id).rank-group(collateralPersonId).rank),
          });
      }
      for(const familyId of rightAncestors)if(!leftAncestors.has(familyId))
        sideMoveMap.set(`${familyId}\0${right.id}\0${left.id}\0+1`,{
          familyId,anchorId:right.id,otherId:left.id,side:1,youngestRank,
          ...(rootId&&byId.has(rootId)?{rootConstrained:true,
            rootDistance:Math.max(0,group(right.id).rank-Math.max(...(familyById.get(familyId)?.spouses||[])
              .filter(id=>byId.has(id)).map(id=>group(id).rank),-Infinity))}:{}),
          rootOrder:Math.min(rootTraversalOrder.get(left.id)??Infinity,rootTraversalOrder.get(right.id)??Infinity),
          anchorRank:group(right.id).rank,ancestorRank:Math.max(...(familyById.get(familyId)?.spouses||[])
            .filter(id=>byId.has(id)).map(id=>group(id).rank),-Infinity),
        });
      for(const familyId of rightAncestors)if(!leftAncestors.has(familyId)){
        const ancestor=familyById.get(familyId);
        const lineage=ancestorPeopleIds(right.id);
        const lineageChildren=(ancestor?.children||[]).filter(id=>lineage.has(id));
        const partnerBlockIds=[...new Set(lineageChildren.flatMap(lineageId=>
          families.filter(family=>family.spouses.includes(lineageId)).flatMap(family=>family.spouses)))];
        for(const collateralPersonId of ancestor?.children||[])if(!lineage.has(collateralPersonId)&&
          (byId.get(collateralPersonId)?.x??Infinity)-boxW/2<right.x+boxW/2-0.001)
          sideMoveMap.set(`${familyId}\0collateral\0${collateralPersonId}\0${right.id}\0+1`,{
            familyId,collateralPersonId,partnerBlockIds,anchorId:right.id,otherId:left.id,side:1,youngestRank,
            rootOrder:Math.min(rootTraversalOrder.get(left.id)??Infinity,rootTraversalOrder.get(right.id)??Infinity),
            rootConstrained:Boolean(rootId&&byId.has(rootId)),anchorRank:group(right.id).rank,
            ancestorRank:group(collateralPersonId).rank,
            rootDistance:Math.max(0,group(right.id).rank-group(collateralPersonId).rank),
          });
      }
    }
    if(rootId&&byId.has(rootId)){
      const rootFamily=(parentFamiliesByChild.get(rootId)||[])
        .find(family=>family.spouses.length>=2)||(parentFamiliesByChild.get(rootId)||[])[0];
      const rootParents=rootFamily?.spouses.map(id=>byId.get(id)).filter(Boolean).sort((a,b)=>a.x-b.x)||[];
      if(rootParents.length>=2){
        const [left,right]=rootParents;
        const leftAncestors=ancestorFamilyIds(left.id),rightAncestors=ancestorFamilyIds(right.id);
        for(const [anchor,other,side,ancestors,opposite] of [
          [left,right,-1,leftAncestors,rightAncestors],[right,left,1,rightAncestors,leftAncestors],
        ])for(const familyId of ancestors)if(!opposite.has(familyId)){
          const ancestorRank=Math.max(...(familyById.get(familyId)?.spouses||[])
            .filter(id=>byId.has(id)).map(id=>group(id).rank),-Infinity);
          sideMoveMap.set(`root\0${familyId}\0${anchor.id}\0${side}`,{
            familyId,anchorId:anchor.id,otherId:other.id,side,rootConstrained:true,
            rootDistance:Math.max(0,group(anchor.id).rank-ancestorRank),
            rootOrder:rootTraversalOrder.get(anchor.id)??Infinity,
            youngestRank:-Infinity,anchorRank:group(anchor.id).rank,ancestorRank,
          });
        }
      }
    }
    // Start at the root and spread constraints outward through parents and
    // grandparents. Without a selected root, retain the descendant-first pass.
    const orderedSideMoves=[...sideMoveMap.values()].sort((a,b)=>{
      if(Boolean(a.rootConstrained)!==Boolean(b.rootConstrained))
        return Number(Boolean(a.rootConstrained))-Number(Boolean(b.rootConstrained));
      if(a.rootConstrained&&b.rootConstrained)
        return a.rootDistance-b.rootDistance||a.rootOrder-b.rootOrder||a.anchorRank-b.anchorRank||
          a.familyId.localeCompare(b.familyId)||a.anchorId.localeCompare(b.anchorId);
      if(rootId&&byId.has(rootId))
        return a.rootOrder-b.rootOrder||a.anchorRank-b.anchorRank||
          a.familyId.localeCompare(b.familyId)||a.anchorId.localeCompare(b.anchorId);
      return b.youngestRank-a.youngestRank||b.anchorRank-a.anchorRank||
        b.ancestorRank-a.ancestorRank||a.familyId.localeCompare(b.familyId)||
        a.anchorId.localeCompare(b.anchorId);
    });
    for(const move of orderedSideMoves){
      const sideBefore=familySideScore();
      const ancestor=familyById.get(move.familyId);
      if(!ancestor?.spouses.length)continue;
      const anchor=byId.get(move.anchorId);
      const movePersonId=move.collateralPersonId||ancestor.spouses[0];
      const ancestorGroup=group(movePersonId);
      const row=rows[ancestorGroup.rank];
      const other=byId.get(move.otherId);
      if(!anchor||!other||!row)continue;
      const boundary=anchor.x+move.side*boxW/2;
      const movedPeople=move.collateralPersonId?[move.collateralPersonId]:ancestor.spouses;
      const ancestorXs=movedPeople.map(id=>byId.get(id)?.x).filter(Number.isFinite);
      const currentEdge=move.side<0?Math.max(...ancestorXs)+boxW/2:Math.min(...ancestorXs)-boxW/2;
      if((move.side<0&&currentEdge<=boundary+0.001)||(move.side>0&&currentEdge>=boundary-0.001))continue;
      // Move the whole ancestral couple together. Moving only the first
      // spouse's sibling unit leaves the other spouse behind and makes the
      // side constraint impossible to satisfy in deep trees.
      const rowUnits=makeRowUnits(row);
      let unit;
      if(move.collateralPersonId){
        const siblingUnit=rowUnits.find(candidate=>candidate.includes(ancestorGroup))||[ancestorGroup];
        const partnerIndexes=(move.partnerBlockIds||[])
          .map(id=>row.findIndex(groupValue=>groupValue.members.includes(id))).filter(index=>index>=0);
        const siblingIndexes=siblingUnit.map(groupValue=>row.indexOf(groupValue)).filter(index=>index>=0);
        const relatedIndexes=[...partnerIndexes,...siblingIndexes];
        if(relatedIndexes.length){
          const firstRelatedIndex=Math.min(...relatedIndexes),lastRelatedIndex=Math.max(...relatedIndexes);
          unit=row.slice(firstRelatedIndex,lastRelatedIndex+1);
        }else unit=siblingUnit.slice();
      }else{
        const spouseIndexes=ancestor.spouses.map(id=>row.findIndex(groupValue=>groupValue.members.includes(id)))
          .filter(index=>index>=0);
        const relatedIndexes=spouseIndexes.length?spouseIndexes:[row.indexOf(ancestorGroup)];
        const firstRelatedIndex=Math.min(...relatedIndexes),lastRelatedIndex=Math.max(...relatedIndexes);
        unit=row.slice(firstRelatedIndex,lastRelatedIndex+1)
          .sort((a,b)=>row.indexOf(a)-row.indexOf(b));
      }
      const unitSpan=unit.reduce((sum,groupValue,index)=>sum+
        (index<unit.length-1?groupValue.members.length*step:(groupValue.members.length-1)*step),0);
      const targetCenter=boundary+move.side*(unitSpan/2+boxW/2+step/2);
      const beforeX=new Map(nodes.map(node=>[node.id,node.x]));
      const beforeScore=routeScore(paths,scoreRouteCrossings);
      const sideDisplacement=()=>{
        const anchorX=byId.get(move.anchorId)?.x;
        const sideIds=move.collateralPersonId?unit.flatMap(groupValue=>groupValue.members):ancestor.spouses;
        const xs=sideIds.map(id=>byId.get(id)?.x).filter(Number.isFinite);
        if(!Number.isFinite(anchorX)||!xs.length)return Infinity;
        return move.side<0?Math.max(0,Math.max(...xs)+boxW/2-(anchorX-boxW/2)):
          Math.max(0,(anchorX+boxW/2)-(Math.min(...xs)-boxW/2));
      };
      const sideDisplacementBefore=sideDisplacement();
      const beforeUnits=row.slice();
      const units=makeRowUnits(row);
      const movingIndex=units.findIndex(candidate=>candidate.some(groupValue=>unit.includes(groupValue)));
      if(movingIndex>=0){
        const movingUnit=unit;
        const remaining=units.filter(candidate=>!candidate.some(groupValue=>unit.includes(groupValue)));
        const unitCenter=unitValue=>unitValue.reduce((sum,groupValue)=>sum+
          groupValue.members.reduce((groupSum,id)=>groupSum+(byId.get(id)?.x??0),0)/groupValue.members.length,0)/unitValue.length;
        let insertionIndex=remaining.findIndex(candidate=>unitCenter(candidate)>targetCenter);
        if(insertionIndex<0)insertionIndex=remaining.length;
        remaining.splice(insertionIndex,0,movingUnit);
        if(remaining.some((candidate,index)=>candidate!==units[index])){
          applyRowUnits(row,remaining);
          refreshRouteGeometry();
          rebuildPaths();
          const reorderedScore=routeScore(paths,scoreRouteCrossings,beforeScore.crossings),reorderedSide=familySideScore();
          if((reorderedScore.overlaps<=beforeScore.overlaps&&
            reorderedScore.crossings<=beforeScore.crossings&&sideScoreImproved(reorderedSide,sideBefore))||
            ((move.rootConstrained||Number.isFinite(move.rootOrder))&&
              reorderedScore.overlaps<=beforeScore.overlaps&&
              reorderedScore.crossings<=beforeScore.crossings&&
              sideDisplacement()<sideDisplacementBefore-0.001)){
            concreteCrossings=globalRouteCost();
            reordered=true;
            movedAny=true;
          }
          row.splice(0,row.length,...beforeUnits);
          for(const [id,x] of beforeX)byId.get(id).x=x;
          refreshRouteGeometry();
          rebuildPaths();
        }
      }
      const desired=row.map(groupValue=>byId.get(groupValue.members[0]).x);
      let cursor=targetCenter-unitSpan/2;
      for(const groupValue of unit){
        const index=row.indexOf(groupValue);
        if(index<0)continue;
        desired[index]=cursor;
        cursor+=groupValue.members.length*step;
      }
      if(move.rootConstrained){
        const unitIndexes=unit.map(groupValue=>row.indexOf(groupValue)).filter(index=>index>=0);
        const firstUnitIndex=Math.min(...unitIndexes),lastUnitIndex=Math.max(...unitIndexes);
        let leftLimit=desired[firstUnitIndex];
        for(let index=firstUnitIndex-1;index>=0;index--){
          leftLimit-=row[index].members.length*step;
          desired[index]=Math.min(desired[index],leftLimit);
          leftLimit=desired[index];
        }
        let rightLimit=desired[lastUnitIndex]+row[lastUnitIndex].members.length*step;
        for(let index=lastUnitIndex+1;index<row.length;index++){
          desired[index]=Math.max(desired[index],rightLimit);
          rightLimit=desired[index]+row[index].members.length*step;
        }
      }
      applyGenerationX(row,desired,true);
      refreshRouteGeometry();
      rebuildPaths();
      const afterScore=routeScore(paths,scoreRouteCrossings,beforeScore.crossings),sideAfter=familySideScore();
      if((afterScore.overlaps<=beforeScore.overlaps&&
        afterScore.crossings<=beforeScore.crossings&&sideScoreImproved(sideAfter,sideBefore))||
        ((move.rootConstrained||Number.isFinite(move.rootOrder))&&
          afterScore.overlaps<=beforeScore.overlaps&&
          afterScore.crossings<=beforeScore.crossings&&
          sideDisplacement()<sideDisplacementBefore-0.001)){
        concreteCrossings=globalRouteCost();
        reordered=true;
        movedAny=true;
      }else{
        row.splice(0,row.length,...beforeUnits);
        for(const [id,x] of beforeX)byId.get(id).x=x;
        refreshRouteGeometry();
        rebuildPaths();
        if(move.rootConstrained)continue;
        // If the ancestor block is pinned at its generation's outer edge,
        // move the complete partnership unit inward instead of leaving the
        // branch overlapping its partner's side. Reflow the rest of that
        // generation and accept only when this reduces the side violations
        // without creating crossings or card collisions.
        const partnerGroup=group(anchor.id);
        const partnerRow=rows[partnerGroup.rank];
        if(partnerRow){
          const partnerUnits=makeRowUnits(partnerRow);
          const partnershipUnit=partnerUnits.find(candidate=>candidate.includes(partnerGroup));
          const targetAnchorX=move.side<0
            ?currentEdge+boxW/2+step/2
            :currentEdge-boxW/2-step/2;
          const delta=targetAnchorX-anchor.x;
          if(partnershipUnit&&delta*move.side< -0.001){
            const partnerRowBefore=partnerRow.slice();
            const partnerDesired=partnerRow.map(groupValue=>byId.get(groupValue.members[0]).x);
            for(const groupValue of partnershipUnit){
              const index=partnerRow.indexOf(groupValue);
              if(index>=0)partnerDesired[index]+=delta;
            }
            applyGenerationX(partnerRow,partnerDesired,true);
            refreshRouteGeometry();
            rebuildPaths();
            const partnershipSide=familySideScore();
            const partnershipScore=routeScore(paths,scoreRouteCrossings,beforeScore.crossings);
            if(partnershipScore.crossings<=beforeScore.crossings&&
              partnershipScore.overlaps<=beforeScore.overlaps&&sideScoreImproved(partnershipSide,sideBefore)){
              concreteCrossings=globalRouteCost();
              reordered=true;
              movedAny=true;
            }else{
              partnerRow.splice(0,partnerRow.length,...partnerRowBefore);
              for(const [id,x] of beforeX)byId.get(id).x=x;
              refreshRouteGeometry();
              rebuildPaths();
            }
          }
        }
      }
    }
    if(!movedAny)break;
  }
  searchOptions.onStage?.('ancestor-sides');
  // Keep the root itself centered below its parents without moving either
  // ancestral branch. Reposition the whole sibling block, preserving its
  // internal order, and make room by moving surrounding people outward.
  if(rootId&&byId.has(rootId)){
    const family=(parentFamiliesByChild.get(rootId)||[])
      .find(candidate=>candidate.spouses.length>=2)||(parentFamiliesByChild.get(rootId)||[])[0];
    if(family?.spouses.length>=2){
      const root=byId.get(rootId),row=rows[group(rootId).rank];
      const parentCenter=family.spouses.reduce((sum,id)=>sum+(byId.get(id)?.x??0),0)/family.spouses.length;
      const siblingBlock=[...new Set(family.children.map(id=>group(id)))].filter(value=>value.rank===group(rootId).rank)
        .sort((a,b)=>row.indexOf(a)-row.indexOf(b));
      const rootIndex=siblingBlock.indexOf(group(rootId));
      if(row&&root&&rootIndex>=0){
        const beforeX=new Map(nodes.map(node=>[node.id,node.x])),beforeScore=routeScore(paths,scoreRouteCrossings);
        const desired=row.map(value=>byId.get(value.members[0]).x);
        const firstIndex=row.indexOf(siblingBlock[0]);
        let start=parentCenter-siblingBlock.slice(0,rootIndex).reduce((sum,value)=>sum+value.members.length*step,0);
        let leftLimit=start;
        for(let index=firstIndex-1;index>=0;index--){
          leftLimit-=row[index].members.length*step;
          desired[index]=Math.min(desired[index],leftLimit);
          leftLimit=desired[index];
        }
        let cursor=start;
        for(const value of siblingBlock){
          desired[row.indexOf(value)]=cursor;
          cursor+=value.members.length*step;
        }
        let rightLimit=cursor;
        for(let index=row.indexOf(siblingBlock.at(-1))+1;index<row.length;index++){
          desired[index]=Math.max(desired[index],rightLimit);
          rightLimit=desired[index]+row[index].members.length*step;
        }
        if(start<0){
          const shift=-start;
          for(const node of nodes)node.x+=shift;
          desired.forEach((value,index)=>desired[index]=value+shift);
        }
        applyGenerationX(row,desired,true);
        refreshRouteGeometry();
        rebuildPaths();
        const afterScore=routeScore(paths,scoreRouteCrossings,beforeScore.crossings);
        if(afterScore.crossings>beforeScore.crossings||afterScore.overlaps>beforeScore.overlaps||
          afterScore.familyJunctions>beforeScore.familyJunctions||Math.abs(root.x-parentCenter)>0.001){
          for(const [id,x] of beforeX)byId.get(id).x=x;
          refreshRouteGeometry();
          rebuildPaths();
        }else{
          concreteCrossings=globalRouteCost();
          reordered=true;
        }
      }
    }
  }
  // Ancestor branches at the outer edge of a generation must be allowed to
  // move past x=0. Translate the complete finished graph back into positive
  // coordinates only after those side constraints have been applied.
  const minimumX=Math.min(0,...nodes.map(node=>node.x));
  if(minimumX<0){
    for(const node of nodes)node.x-=minimumX;
    refreshRouteGeometry();
    rebuildPaths();
  }
  // Final card-order pass after all family-side and centering moves. Test
  // adjacent complete blocks for shorter routes, while preserving each
  // family's achieved centering and every higher-priority route constraint.
  let lengthSwapBudget=largeModelForOrdering?120:360;
  for(let pass=0;pass<3&&lengthSwapBudget>0;pass++){
    let changed=false;
    for(const row of rows){
      if(lengthSwapBudget<=0)break;
      const units=makeRowUnits(row);
      for(let index=0;index<units.length-1&&lengthSwapBudget>0;index++){
        if(!unitPressure(units[index])&&!unitPressure(units[index+1]))continue;
        lengthSwapBudget--;
        const beforeRows=rows.map(currentRow=>currentRow.slice());
        const beforeX=new Map(nodes.map(node=>[node.id,node.x]));
        const beforeOffsets=familyBlockOffsets();
        [units[index],units[index+1]]=[units[index+1],units[index]];
        applyRowUnits(row,units);
        refreshRouteGeometry();
        rebuildPaths();
        // Most adjacent swaps make routes longer. Reject those with this
        // linear-time check before running the more expensive global crossing
        // and family-side scoring.
        const closerSiblings=siblingDistance()<concreteCrossings[5]-0.001;
        const tighterFamily=familyBlockDistance()<concreteCrossings[6]-0.001;
        const shorterPath=pathLength()<concreteCrossings[7]-0.001;
        const promising=closerSiblings||tighterFamily||shorterPath;
        const candidate=promising?globalRouteCost():null;
        const afterOffsets=promising?familyBlockOffsets():null;
        const centeringPreserved=afterOffsets&&[...afterOffsets].every(([key,offset])=>
          offset<=(beforeOffsets.get(key)??offset)+0.001);
        if(centeringPreserved&&betterGlobalRouteCost(candidate,concreteCrossings)){
          concreteCrossings=candidate;
          reordered=true;
          changed=true;
        }else{
          [units[index],units[index+1]]=[units[index+1],units[index]];
          rows.forEach((currentRow,rowIndex)=>currentRow.splice(0,currentRow.length,...beforeRows[rowIndex]));
          for(const [id,x] of beforeX)byId.get(id).x=x;
          refreshRouteGeometry();
          rebuildPaths();
        }
      }
    }
    if(!changed)break;
  }
  // Adjacent swaps can get stuck when a good family ordering requires one
  // complete block to pass a single neighbour. Try bounded two-slot moves;
  // sibling blocks and partner units remain indivisible throughout.
  let blockMoveBudget=largeModelForOrdering?48:120;
  for(let pass=0;pass<2&&blockMoveBudget>0;pass++){
    let changed=false;
    for(const row of rows){
      if(blockMoveBudget<=0)break;
      let units=makeRowUnits(row);
      for(let from=0;from<units.length&&blockMoveBudget>0;from++){
        if(!unitPressure(units[from]))continue;
        for(const delta of [-2,2]){
          const to=from+delta;
          if(to<0||to>=units.length||blockMoveBudget<=0)continue;
          blockMoveBudget--;
          const beforeRows=rows.map(currentRow=>currentRow.slice());
          const beforeX=new Map(nodes.map(node=>[node.id,node.x]));
          const beforeOffsets=familyBlockOffsets();
          const candidateUnits=units.slice();
          const [moving]=candidateUnits.splice(from,1);
          candidateUnits.splice(to,0,moving);
          applyRowUnits(row,candidateUnits);
          refreshRouteGeometry();
          rebuildPaths();
          const promising=siblingDistance()<concreteCrossings[5]-0.001||
            familyBlockDistance()<concreteCrossings[6]-0.001||
            pathLength()<concreteCrossings[7]-0.001;
          const candidate=promising?globalRouteCost():null;
          const afterOffsets=promising?familyBlockOffsets():null;
          const centeringPreserved=afterOffsets&&[...afterOffsets].every(([key,offset])=>
            offset<=(beforeOffsets.get(key)??offset)+0.001);
          if(centeringPreserved&&betterGlobalRouteCost(candidate,concreteCrossings)){
            concreteCrossings=candidate;
            units=candidateUnits;
            reordered=true;
            changed=true;
            break;
          }
          rows.forEach((currentRow,rowIndex)=>currentRow.splice(0,currentRow.length,...beforeRows[rowIndex]));
          for(const [id,x] of beforeX)byId.get(id).x=x;
          refreshRouteGeometry();
          rebuildPaths();
        }
      }
    }
    if(!changed)break;
  }
  // Walk each connected partner/family unit left and right in the generation
  // row. Unlike an ordering swap, this tests whether a small translation can
  // shorten routes while retaining the current family order and spacing.
  const rowCardsDoNotOverlap=row=>{
    const cards=row.flatMap(groupValue=>groupValue.members.map(id=>byId.get(id)))
      .filter(Boolean).sort((a,b)=>a.x-b.x);
    return cards.every((card,index)=>index===0||card.x-cards[index-1].x>=boxW-0.001);
  };
  const familyOffsetsDoNotWorsen=(before,after)=>[...after].every(([key,offset])=>
    offset<=(before.get(key)??offset)+0.001);
  const nonWorseningGeometry=(candidate,current)=>candidate[0]<=current[0]&&
    candidate[1]<=current[1]&&candidate[2]<=current[2]&&candidate[3]<=current[3]+0.001&&
    candidate[4]<=current[4]&&candidate[5]<=current[5]+0.001&&
    candidate[6]<=current[6]+0.001&&candidate[7]<current[7]-0.001;
  let translationBudget=largeModelForOrdering?72:180;
  const translationSteps=[-2,-1,-0.5,0.5,1,2].map(multiplier=>multiplier*step);
  for(let pass=0;pass<3&&translationBudget>0;pass++){
    let changed=false;
    for(const row of rows){
      if(translationBudget<=0)break;
      const units=makeRowUnits(row);
      for(const unit of units){
        if(translationBudget<=0)break;
        if(!unitPressure(unit))continue;
        const unitIds=unit.flatMap(groupValue=>groupValue.members);
        const beforeX=new Map(unitIds.map(id=>[id,byId.get(id).x]));
        const beforeOffsets=familyBlockOffsets();
        for(const dx of translationSteps){
          if(translationBudget<=0)break;
          translationBudget--;
          for(const id of unitIds)byId.get(id).x=beforeX.get(id)+dx;
          if(Math.min(...unitIds.map(id=>byId.get(id).x))<0||!rowCardsDoNotOverlap(row)){
            for(const [id,x] of beforeX)byId.get(id).x=x;
            continue;
          }
          refreshRouteGeometry();
          rebuildPaths();
          const shorterPath=pathLength()<concreteCrossings[7]-0.001;
          const closerSiblings=siblingDistance()<=concreteCrossings[5]+0.001;
          const closerFamily=familyBlockDistance()<=concreteCrossings[6]+0.001;
          const candidate=shorterPath&&closerSiblings&&closerFamily?globalRouteCost():null;
          const afterOffsets=candidate?familyBlockOffsets():null;
          if(candidate&&familyOffsetsDoNotWorsen(beforeOffsets,afterOffsets)&&
            nonWorseningGeometry(candidate,concreteCrossings)){
            concreteCrossings=candidate;
            changed=true;
            reordered=true;
            break;
          }
          for(const [id,x] of beforeX)byId.get(id).x=x;
          refreshRouteGeometry();
          rebuildPaths();
        }
      }
    }
    if(!changed)break;
  }
  // A long family bus can cut across several unrelated vertical stems even
  // when the generation order is otherwise locally optimal. For each such
  // actual route conflict, move the complete affected sibling/partner unit
  // just outside the bus span. This targets the geometric cause of the
  // crossing, rather than trying more arbitrary adjacent swaps.
  if(nodes.length>=300&&concreteCrossings[0]>10){
    concreteCrossings=globalRouteCost();
    let escapeBudget=260;
    for(let round=0;round<8&&concreteCrossings[0]>10&&escapeBudget>0;round++){
      let accepted=false;
      const pairs=findConflictingPathPairs(paths);
      escapeSearch: for(const [firstPath,secondPath] of pairs){
        const combinations=[];
        if(firstPath.kind==='bus'&&['child','descent'].includes(secondPath.kind))
          combinations.push([firstPath,secondPath]);
        if(secondPath.kind==='bus'&&['child','descent'].includes(firstPath.kind))
          combinations.push([secondPath,firstPath]);
        for(const [busPath,verticalPath] of combinations){
          const sourceFamily=families.find(family=>family.id===verticalPath.family);
          const sourceIds=verticalPath.kind==='child'?
            (verticalPath.child?[verticalPath.child]:[]):(sourceFamily?.spouses||[]);
          const sourceGroups=[...new Set(sourceIds.map(id=>group(id)).filter(Boolean))];
          for(const sourceGroup of sourceGroups){
            const row=rows[sourceGroup.rank];
            if(!row||row.length<2)continue;
            const units=makeRowUnits(row);
            const siblingBlock=familyChildBlocks
              .filter(block=>block.includes(sourceGroup)&&block.every(value=>value.rank===sourceGroup.rank))
              .sort((a,b)=>b.length-a.length)[0]||[sourceGroup];
            const blockGroups=new Set(siblingBlock);
            const movingIndexes=units.map((unit,index)=>
              unit.some(value=>blockGroups.has(value))?index:-1).filter(index=>index>=0);
            if(!movingIndexes.length)continue;
            const movingUnits=movingIndexes.map(index=>units[index]);
            const movingCount=movingUnits.reduce((sum,unit)=>sum+
              unit.reduce((count,value)=>count+value.members.length,0),0);
            const rowCount=units.reduce((sum,unit)=>sum+
              unit.reduce((count,value)=>count+value.members.length,0),0);
            if(movingCount>=rowCount)continue;
            const baseUnits=units.filter((_,index)=>!movingIndexes.includes(index));
            const remainingSlots=baseUnits.flatMap(unit=>unit.flatMap(value=>value.members
              .map(id=>byId.get(id)?.x).filter(Number.isFinite))).sort((a,b)=>a-b);
            if(remainingSlots.length<movingCount)continue;
            const [busStart,busEnd]=busPath.points.reduce((range,point)=>[
              Math.min(range[0],point[0]),Math.max(range[1],point[0])
            ],[Infinity,-Infinity]);
            const candidateIndexes=[];
            let personOffset=0;
            for(let index=0;index<=baseUnits.length;index++){
              if(index>0)personOffset+=baseUnits[index-1].reduce((count,value)=>count+value.members.length,0);
              if(personOffset+movingCount>remainingSlots.length)continue;
              const left=remainingSlots[personOffset],right=remainingSlots[personOffset+movingCount-1];
              if(right+boxW/2<busStart-0.001||left-boxW/2>busEnd+0.001)
                candidateIndexes.push(index);
            }
            if(!candidateIndexes.length)continue;
            const originalSourceX=sourceGroups.reduce((sum,value)=>sum+
              value.members.reduce((inner,id)=>inner+(byId.get(id)?.x??0),0)/value.members.length,0)/sourceGroups.length;
            candidateIndexes.sort((a,b)=>{
              const distance=index=>{
                const offset=baseUnits.slice(0,index).reduce((sum,unit)=>sum+
                  unit.reduce((count,value)=>count+value.members.length,0),0);
                const start=remainingSlots[offset],end=remainingSlots[offset+movingCount-1];
                return Math.abs((start+end)/2-originalSourceX);
              };
              return distance(a)-distance(b);
            });
            for(const destination of candidateIndexes){
              if(escapeBudget--<=0)break escapeSearch;
              const beforeRows=rows.map(currentRow=>currentRow.slice());
              const beforeX=new Map(nodes.map(node=>[node.id,node.x]));
              const nextUnits=baseUnits.slice();
              nextUnits.splice(destination,0,...movingUnits);
              applyRowUnits(row,nextUnits);
              refreshRouteGeometry();
              rebuildPaths();
              const candidate=globalRouteCost(concreteCrossings[0]);
              if(betterGlobalRouteCost(candidate,concreteCrossings)){
                concreteCrossings=candidate;
                reordered=true;
                accepted=true;
                break escapeSearch;
              }
              rows.forEach((currentRow,index)=>currentRow.splice(0,currentRow.length,...beforeRows[index]));
              for(const [id,x] of beforeX)byId.get(id).x=x;
              refreshRouteGeometry();
              rebuildPaths();
            }
          }
        }
      }
      if(!accepted)break;
    }
  }
  // Sift only units implicated by the remaining rendered conflicts, but test
  // every insertion point in their generation. The earlier local sweeps look
  // only a few slots away and can miss a long-range move that shortens a bus
  // enough to clear several unrelated stems at once.
  if(nodes.length>=300&&concreteCrossings[0]>10){
    concreteCrossings=globalRouteCost();
    let siftBudget=5200;
    for(let round=0;round<10&&concreteCrossings[0]>10&&siftBudget>0;round++){
      const sources=new Map();
      const addSource=id=>{
        const sourceGroup=group(id);
        if(!sourceGroup)return;
        const block=familyChildBlocks
          .filter(value=>value.includes(sourceGroup)&&value.every(item=>item.rank===sourceGroup.rank))
          .sort((a,b)=>b.length-a.length)[0]||[sourceGroup];
        const key=`${sourceGroup.rank}:${block.map(item=>item.members[0]).sort().join('|')}`;
        if(!sources.has(key))sources.set(key,{rank:sourceGroup.rank,block:new Set(block),pressure:0});
        sources.get(key).pressure++;
      };
      for(const [firstPath,secondPath] of findConflictingPathPairs(paths)){
        for(const [path,other] of [[firstPath,secondPath],[secondPath,firstPath]]){
          if(path.kind==='child'&&path.child)addSource(path.child);
          else if(path.kind==='descent'){
            const family=families.find(value=>value.id===path.family);
            for(const id of family?.spouses||[])addSource(id);
          }else if(path.kind==='bus'){
            const family=families.find(value=>value.id===path.family);
            if(!family)continue;
            // Moving the child endpoint that determines a bus extreme can
            // collapse a long horizontal run without moving its ancestors.
            const childGroups=[...new Set(family.children.map(id=>group(id)).filter(Boolean))]
              .sort((a,b)=>{
                const ax=a.members.reduce((sum,id)=>sum+(byId.get(id)?.x??0),0)/a.members.length;
                const bx=b.members.reduce((sum,id)=>sum+(byId.get(id)?.x??0),0)/b.members.length;
                return ax-bx;
              });
            for(const endpoint of [childGroups[0],childGroups.at(-1)])
              if(endpoint)for(const id of endpoint.members)addSource(id);
          }
          if(other.kind==='bus'&&path.kind==='bus'){
            const family=families.find(value=>value.id===path.family);
            for(const id of family?.spouses||[])addSource(id);
          }
        }
      }
      const orderedSources=[...sources.values()].sort((a,b)=>b.pressure-a.pressure||a.rank-b.rank);
      let accepted=false;
      for(const source of orderedSources){
        if(siftBudget<=0)break;
        const row=rows[source.rank];
        if(!row||row.length<2)continue;
        const units=makeRowUnits(row);
        const movingIndexes=units.map((unit,index)=>
          unit.some(value=>source.block.has(value))?index:-1).filter(index=>index>=0);
        if(!movingIndexes.length)continue;
        const movingUnits=movingIndexes.map(index=>units[index]);
        const movingCount=movingUnits.reduce((sum,unit)=>sum+
          unit.reduce((count,value)=>count+value.members.length,0),0);
        const rowCount=units.reduce((sum,unit)=>sum+
          unit.reduce((count,value)=>count+value.members.length,0),0);
        if(movingCount>=rowCount*0.7)continue;
        const baseUnits=units.filter((_,index)=>!movingIndexes.includes(index));
        const originalIndexes=new Set(movingIndexes);
        let bestCost=concreteCrossings,bestOrder=null,bestX=null;
        const beforeOffsets=familyBlockOffsets();
        for(let destination=0;destination<=baseUnits.length&&siftBudget>0;destination++){
          const shiftedDestination=destination;
          const currentStart=movingIndexes[0];
          if(shiftedDestination===currentStart)continue;
          siftBudget--;
          const beforeRows=rows.map(currentRow=>currentRow.slice());
          const beforeX=new Map(nodes.map(node=>[node.id,node.x]));
          const candidateUnits=baseUnits.slice();
          candidateUnits.splice(shiftedDestination,0,...movingUnits);
          applyRowUnits(row,candidateUnits);
          refreshRouteGeometry();
          rebuildPaths();
          const routeCrossings=scoreRouteCrossings(paths);
          const shorterPath=pathLength()<bestCost[7]-0.001;
          const tighterFamily=familyBlockDistance()<bestCost[6]-0.001;
          const closerSiblings=siblingDistance()<bestCost[5]-0.001;
          if(routeCrossings<bestCost[0]||
            (routeCrossings===bestCost[0]&&(shorterPath||tighterFamily||closerSiblings))){
            const candidate=globalRouteCost();
            const afterOffsets=familyBlockOffsets();
            if(familyOffsetsDoNotWorsen(beforeOffsets,afterOffsets)&&
              candidate[5]<=concreteCrossings[5]+0.001&&betterGlobalRouteCost(candidate,bestCost)){
              bestCost=candidate;
              bestOrder=row.slice();
              bestX=new Map(row.flatMap(value=>value.members.map(id=>[id,byId.get(id).x])));
            }
          }
          rows.forEach((currentRow,index)=>currentRow.splice(0,currentRow.length,...beforeRows[index]));
          for(const [id,x] of beforeX)byId.get(id).x=x;
          refreshRouteGeometry();
          rebuildPaths();
          if(!bestOrder&&originalIndexes.size===units.length)break;
        }
        if(bestOrder){
          row.splice(0,row.length,...bestOrder);
          for(const [id,x] of bestX)byId.get(id).x=x;
          refreshRouteGeometry();
          rebuildPaths();
          concreteCrossings=bestCost;
          reordered=true;
          accepted=true;
          break;
        }
      }
      if(!accepted)break;
    }
  }
  // If moving a complete sibling block cannot clear a contact, allow the
  // directly involved partner group to leave that block. Keep partners
  // together and accept the split only when it strictly lowers rendered
  // crossings; this is the narrow exception that avoids sacrificing the
  // rest of the family order for a general-purpose relaxed arrangement.
  if(nodes.length>=300&&concreteCrossings[0]>10){
    concreteCrossings=globalRouteCost();
    let individualBudget=3600;
    for(let round=0;round<8&&concreteCrossings[0]>10&&individualBudget>0;round++){
      const involvedGroups=new Set();
      const addGroup=id=>{const value=group(id);if(value)involvedGroups.add(value);};
      const currentPairs=findConflictingPathPairs(paths);
      for(const [firstPath,secondPath] of currentPairs){
        for(const path of [firstPath,secondPath]){
          if(path.kind==='child'&&path.child)addGroup(path.child);
          else if(path.kind==='descent'){
            const family=families.find(value=>value.id===path.family);
            for(const id of family?.spouses||[])addGroup(id);
          }else if(path.kind==='bus'){
            const family=families.find(value=>value.id===path.family);
            const childGroups=[...new Set((family?.children||[]).map(id=>group(id)).filter(Boolean))]
              .sort((a,b)=>{
                const ax=a.members.reduce((sum,id)=>sum+(byId.get(id)?.x??0),0)/a.members.length;
                const bx=b.members.reduce((sum,id)=>sum+(byId.get(id)?.x??0),0)/b.members.length;
                return ax-bx;
              });
            for(const endpoint of [childGroups[0],childGroups.at(-1)])
              if(endpoint)involvedGroups.add(endpoint);
          }
        }
      }
      const pressure=new Map([...involvedGroups].map(value=>[value,0]));
      for(const [firstPath,secondPath] of currentPairs)for(const path of [firstPath,secondPath]){
        const people=new Set(path.person_ids||[]);
        for(const value of involvedGroups)
          if(value.members.some(id=>people.has(id)))pressure.set(value,pressure.get(value)+1);
      }
      const candidates=[...involvedGroups].sort((a,b)=>pressure.get(b)-pressure.get(a));
      let accepted=false;
      for(const sourceGroup of candidates){
        if(individualBudget<=0)break;
        const row=rows[sourceGroup.rank];
        if(!row||row.length<2||!row.includes(sourceGroup))continue;
        const units=row.map(value=>[value]);
        const sourceIndex=units.findIndex(unit=>unit.includes(sourceGroup));
        const movingUnit=units[sourceIndex];
        const baseUnits=units.filter((_,index)=>index!==sourceIndex);
        let bestCost=concreteCrossings,bestOrder=null,bestX=null;
        const beforeOffsets=familyBlockOffsets();
        for(let destination=0;destination<=baseUnits.length&&individualBudget>0;destination++){
          if(destination===sourceIndex)continue;
          individualBudget--;
          const beforeRows=rows.map(currentRow=>currentRow.slice());
          const beforeX=new Map(nodes.map(node=>[node.id,node.x]));
          const nextUnits=baseUnits.slice();
          nextUnits.splice(destination,0,...movingUnit);
          applyRowUnits(row,nextUnits);
          refreshRouteGeometry();
          rebuildPaths();
          const routeCrossings=scoreRouteCrossings(paths);
          const shorterPath=pathLength()<bestCost[7]-0.001;
          const tighterFamily=familyBlockDistance()<bestCost[6]-0.001;
          const closerSiblings=siblingDistance()<bestCost[5]-0.001;
          if(routeCrossings<bestCost[0]||
            (routeCrossings===bestCost[0]&&(shorterPath||tighterFamily||closerSiblings))){
            const candidate=globalRouteCost();
            const afterOffsets=familyBlockOffsets();
            if(familyOffsetsDoNotWorsen(beforeOffsets,afterOffsets)&&
              candidate[5]<=concreteCrossings[5]+0.001&&betterGlobalRouteCost(candidate,bestCost)){
              bestCost=candidate;
              bestOrder=row.slice();
              bestX=new Map(row.flatMap(value=>value.members.map(id=>[id,byId.get(id).x])));
            }
          }
          rows.forEach((currentRow,index)=>currentRow.splice(0,currentRow.length,...beforeRows[index]));
          for(const [id,x] of beforeX)byId.get(id).x=x;
          refreshRouteGeometry();
          rebuildPaths();
        }
        if(bestOrder){
          row.splice(0,row.length,...bestOrder);
          for(const [id,x] of bestX)byId.get(id).x=x;
          refreshRouteGeometry();
          rebuildPaths();
          concreteCrossings=bestCost;
          reordered=true;
          accepted=true;
          break;
        }
      }
      if(!accepted)break;
    }
  }
  // Move a complete descendant branch to the same side of a conflicting
  // branch in every shared generation. This preserves the branch's internal
  // ordering while allowing a coordinated change that row-only sweeps miss.
  if(nodes.length>=300&&concreteCrossings[0]>10){
    const childFamiliesByGroup=new Map();
    for(const family of families)for(const spouseId of family.spouses){
      const spouseGroup=group(spouseId);
      if(!childFamiliesByGroup.has(spouseGroup))childFamiliesByGroup.set(spouseGroup,[]);
      childFamiliesByGroup.get(spouseGroup).push(family);
    }
    const descendantBranch=path=>{
      const family=families.find(value=>value.id===path.family);
      if(!family?.children.length)return null;
      const seeds=path.kind==='child'&&path.child?[group(path.child)]:family.children.map(id=>group(id));
      const branch=new Set(seeds.filter(Boolean)),queue=[...branch];
      for(let index=0;index<queue.length;index++)for(const childFamily of childFamiliesByGroup.get(queue[index])||[])
        for(const childId of childFamily.children){
          const childGroup=group(childId);
          if(childGroup&&childGroup.rank>queue[index].rank&&!branch.has(childGroup)){
            branch.add(childGroup);
            queue.push(childGroup);
          }
        }
      return branch;
    };
    let branchBudget=720;
    for(let round=0;round<8&&concreteCrossings[0]>10&&branchBudget>0;round++){
      let accepted=false;
      outer: for(const [firstPath,secondPath] of findConflictingPathPairs(paths))
        for(const [movingPath,targetPath] of [[firstPath,secondPath],[secondPath,firstPath]]){
          const movingBranch=descendantBranch(movingPath),targetBranch=descendantBranch(targetPath);
          if(!movingBranch?.size||!targetBranch?.size||[...movingBranch].some(value=>targetBranch.has(value)))continue;
          for(const side of [-1,1]){
            const candidateRows=[];
            for(const row of rows){
              const moving=row.filter(value=>movingBranch.has(value));
              const targets=row.filter(value=>targetBranch.has(value));
              if(!moving.length||!targets.length)continue;
              const remainder=row.filter(value=>!movingBranch.has(value));
              const indexes=targets.map(value=>remainder.indexOf(value)).filter(index=>index>=0);
              if(!indexes.length)continue;
              const next=remainder.slice();
              next.splice(side<0?Math.min(...indexes):Math.max(...indexes)+1,0,...moving);
              if(next.some((value,index)=>value!==row[index]))candidateRows.push([row,next]);
            }
            if(!candidateRows.length)continue;
            branchBudget--;
            const beforeRows=rows.map(row=>row.slice());
            const beforeX=new Map(nodes.map(node=>[node.id,node.x]));
            for(const [row,next] of candidateRows)applyRowUnits(row,next.map(value=>[value]));
            refreshRouteGeometry();
            rebuildPaths();
            const candidate=globalRouteCost(concreteCrossings[0]);
            if(betterGlobalRouteCost(candidate,concreteCrossings)){
              concreteCrossings=candidate;
              reordered=true;
              accepted=true;
              break outer;
            }
            rows.forEach((row,index)=>row.splice(0,row.length,...beforeRows[index]));
            for(const [id,x] of beforeX)byId.get(id).x=x;
            refreshRouteGeometry();
            rebuildPaths();
          }
        }
      if(!accepted)break;
    }
  }
  // Re-test complete multi-partner orders after all row/block moves. The
  // earlier adjacent sweep is greedy and runs before later generations shift;
  // a full small-group permutation can expose a better relationship-side
  // assignment without splitting any partnership group.
  if(nodes.length>=300&&concreteCrossings[0]>10){
    let partnerPermutationBudget=4000;
    for(let round=0;round<3&&concreteCrossings[0]>10&&partnerPermutationBudget>0;round++){
      const pressure=new Map();
      for(const [firstPath,secondPath] of findConflictingPathPairs(paths))for(const path of [firstPath,secondPath])
        for(const id of path.person_ids||[]){
          const value=group(id);
          if(value)pressure.set(value,(pressure.get(value)||0)+1);
        }
      const candidates=[...pressure.keys()].filter(value=>value.members.length>=2&&value.members.length<=5&&
        value.members.some(id=>families.some(family=>family.spouses.includes(id))))
        .sort((a,b)=>pressure.get(b)-pressure.get(a));
      let accepted=false;
      for(const partnerGroup of candidates){
        if(partnerPermutationBudget<=0)break;
        const original=partnerGroup.members.slice();
        const slots=original.map(id=>byId.get(id).x).sort((a,b)=>a-b);
        let bestOrder=null,bestCost=concreteCrossings;
        for(const order of permutations(original)){
          if(partnerPermutationBudget--<=0)break;
          partnerGroup.members.splice(0,partnerGroup.members.length,...order);
          order.forEach((id,index)=>{byId.get(id).x=slots[index];});
          refreshRouteGeometry();
          rebuildPaths();
          const candidate=globalRouteCost(bestCost[0]);
          if(betterGlobalRouteCost(candidate,bestCost)){
            bestOrder=order.slice();
            bestCost=candidate;
          }
        }
        const order=bestOrder||original;
        partnerGroup.members.splice(0,partnerGroup.members.length,...order);
        order.forEach((id,index)=>{byId.get(id).x=slots[index];});
        refreshRouteGeometry();
        rebuildPaths();
        if(bestOrder){
          concreteCrossings=bestCost;
          reordered=true;
          accepted=true;
          break;
        }
      }
      if(!accepted)break;
    }
  }
  // Card-order sweeps reset the lane stack, so optimize routing last. Preserve
  // all cards/generations and accept only fewer crossings, or shorter routes
  // at the same count. This also rebuilds per-child selection highlights.
  searchOptions.onStage?.('final-routing');
  const finalRouteScore=()=>routeScore(paths,scoreRouteCrossings);
  let previousRouteScore=null;
  for(let pass=0;pass<3;pass++){
    optimizeBusLanes(paths,nodes,boxH,6,5000,Infinity,12000,scoreRouteCrossings);
    separateOverlappingBuses(paths,nodes,boxH,scoreRouteCrossings);
    const current=finalRouteScore();
    if(previousRouteScore&&current.crossings===previousRouteScore.crossings&&
      current.overlaps===previousRouteScore.overlaps&&
      Math.abs(current.overlapLength-previousRouteScore.overlapLength)<0.001&&
      Math.abs(current.length-previousRouteScore.length)<0.001)break;
    previousRouteScore=current;
  }
  // A card in the middle of an unrelated relation is clearer when the card
  // can use a free slot in its own generation. Rebuild every relation for each
  // trial so moving somebody's card cannot leave their own links behind.
  for(let move=0;move<8;move++){
    const blocked=findCardPathCollisions(paths,nodes,boxW,boxH);
    if(!blocked.length)break;
    const baseline=routeScore(paths,scoreRouteCrossings);
    const originalPaths=paths.slice(),originalUnions=unions.slice();
    let choice=null;
    const consider=option=>{
      refreshRouteGeometry();
      rebuildPaths();
      const remaining=findCardPathCollisions(paths,nodes,boxW,boxH).length;
      if(remaining>=blocked.length)return;
      const score=routeScore(paths,scoreRouteCrossings,baseline.crossings);
      if(score.crossings<=baseline.crossings&&score.length<=baseline.length+4*step&&
        (!choice||remaining<choice.remaining||
          (remaining===choice.remaining&&(score.crossings<choice.score.crossings||
            (score.crossings===choice.score.crossings&&score.length<choice.score.length)))))
        choice={...option,remaining,score};
    };
    for(const {node} of blocked){
      const cardGroup=group(node.id);
      if(!cardGroup)continue;
      const row=rows[cardGroup.rank];
      if(!row)continue;
      const currentX=node.x;
      // With three partners, the blocker can be between the two people whose
      // relation crosses it. Swap their slots before shifting the whole group.
      if(cardGroup.members.length>2){
        const first=cardGroup.members.indexOf(node.id);
        for(let second=0;second<cardGroup.members.length;second++){
          if(second===first)continue;
          const other=byId.get(cardGroup.members[second]);
          [node.x,other.x]=[other.x,node.x];
          [cardGroup.members[first],cardGroup.members[second]]=
            [cardGroup.members[second],cardGroup.members[first]];
          consider({cardGroup,swap:[node.id,other.id]});
          [node.x,other.x]=[other.x,node.x];
          [cardGroup.members[first],cardGroup.members[second]]=
            [cardGroup.members[second],cardGroup.members[first]];
        }
      }
      const memberXs=new Map(cardGroup.members.map(id=>[id,byId.get(id).x]));
      const neighbours=row.flatMap(value=>value.members.map(id=>byId.get(id)))
        .filter(value=>value&&!memberXs.has(value.id)&&Math.abs(value.x-currentX)<=4*step);
      const candidates=new Set([currentX-step,currentX+step]);
      for(const neighbour of neighbours){candidates.add(neighbour.x-step);candidates.add(neighbour.x+step);}
      const tried=[0,0];
      for(const x of [...candidates].sort((a,b)=>Math.abs(a-currentX)-Math.abs(b-currentX))){
        const dx=x-currentX;
        if(Math.abs(dx)>4*step||Math.min(...memberXs.values())+dx<boxW/2+40)continue;
        for(const [id,oldX] of memberXs)byId.get(id).x=oldX+dx;
        if(!rowCardsDoNotOverlap(row)){
          for(const [id,oldX] of memberXs)byId.get(id).x=oldX;
          continue;
        }
        const side=x<currentX?0:1;
        if(tried[side]++>=2){
          for(const [id,oldX] of memberXs)byId.get(id).x=oldX;
          continue;
        }
        consider({cardGroup,dx});
        for(const [id,oldX] of memberXs)byId.get(id).x=oldX;
      }
    }
    if(!choice){
      refreshRouteGeometry();
      paths.splice(0,paths.length,...originalPaths);
      unions.splice(0,unions.length,...originalUnions);
      break;
    }
    const movedGroup=choice.cardGroup,row=rows[movedGroup.rank];
    const originalRow=row.slice();
    const applyChoice=()=>{
      if(choice.swap){
        const [firstId,secondId]=choice.swap;
        const first=byId.get(firstId),second=byId.get(secondId);
        [first.x,second.x]=[second.x,first.x];
        const a=movedGroup.members.indexOf(firstId),b=movedGroup.members.indexOf(secondId);
        [movedGroup.members[a],movedGroup.members[b]]=[movedGroup.members[b],movedGroup.members[a]];
      }else{
        for(const id of movedGroup.members)byId.get(id).x+=choice.dx;
      }
    };
    applyChoice();
    if(!choice.swap){
      row.splice(row.indexOf(movedGroup),1);
      const leftEdge=value=>Math.min(...value.members.map(id=>byId.get(id).x));
      let insert=row.findIndex(value=>leftEdge(value)>leftEdge(movedGroup));
      if(insert<0)insert=row.length;
      row.splice(insert,0,movedGroup);
    }
    refreshRouteGeometry();
    rebuildPaths();
    optimizeBusLanes(paths,nodes,boxH,3,0,baseline.crossings,1500,scoreRouteCrossings);
    separateOverlappingBuses(paths,nodes,boxH,scoreRouteCrossings);
    if(scoreRouteCrossings(paths)>baseline.crossings||
      findCardPathCollisions(paths,nodes,boxW,boxH).length>=blocked.length){
      if(choice.swap)applyChoice();
      else for(const id of movedGroup.members)byId.get(id).x-=choice.dx;
      row.splice(0,row.length,...originalRow);
      refreshRouteGeometry();
      paths.splice(0,paths.length,...originalPaths);
      unions.splice(0,unions.length,...originalUnions);
      break;
    }
  }
  avoidCardsOnPaths(paths,nodes,boxW,boxH,scoreRouteCrossings);
  optimizePartnerPaths(paths,nodes,boxW,boxH,scoreRouteCrossings);
  const debugCrossings=crossingPoints();
  const debugFamilyJunctions=familyJunctionPoints();
  const warnings=[...(model.warnings||[])];
  if(reordered)warnings.push('Sibling branches were reordered to eliminate crossings; GEDCOM relationships are unchanged.');
  if([...groups.values()].some(g=>g.members.length>3))warnings.push('A person with three partners has only two immediate neighbours; all partners remain together, with the extra partnership routed above their group.');
  for(const f of families)if(!f.spouses.length)warnings.push(`Family ${f.id} has no recorded parent; its children remain visible without parent links.`);
  searchOptions.onStage?.('complete');
  let routedWidth=width;
  for(const node of nodes)routedWidth=Math.max(routedWidth,node.x+boxW/2+40);
  for(const path of paths)for(const point of path.points)
    routedWidth=Math.max(routedWidth,point[0]+40);
  return {nodes,paths,unions,boxW,boxH,width:routedWidth,height:y,mode:'compact',warnings,crossings:debugCrossings.length,debugCrossings,debugFamilyJunctions};
}
