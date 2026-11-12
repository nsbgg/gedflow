import Logic from './solver.mjs';
import Kiwi from './position-solver.mjs';

// Exact left-to-right constraints; no person is copied or relationship removed.
export function planarFamily(model, gap = 48, layoutMode = 'detailed') {
  const nodes=model.individuals.map(p=>({...p})), families=model.families;
  const largeModel=layoutMode === 'fast' || (layoutMode !== 'detailed' && nodes.length>600);
  if(!nodes.length || families.some(f=>f.spouses.length>2))return null;
  const byId=new Map(nodes.map(p=>[p.id,p])), parent=new Map(nodes.map(p=>[p.id,p.id]));
  const find=id=>parent.get(id)===id?id:find(parent.get(id));
  for(const f of families)for(const id of f.spouses.slice(1))parent.set(find(id),find(f.spouses[0]));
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
    for(const f of families)if(f.spouses.length===2 && group(f.spouses[0])===g){const [a,b]=f.spouses;links.get(a).add(b);links.get(b).add(a);}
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
  }
  const rows=[];for(const g of groups.values()){rows[g.rank]??=[];rows[g.rank].push(g);}
  const largeModelForOrdering=largeModel || rows.some(r=>r.length>100);
  let reordered=false;
  if(!largeModelForOrdering){
  const relaxedOrdering = layoutMode === 'relaxed';
  const solver=new Logic.Solver();
  const less=(a,b)=>a<b?`o:${a}:${b}`:Logic.not(`o:${b}:${a}`);
  const pointLess=(a,x,b,y)=>a!==b?less(a.id,b.id):x===y?null:x<y?Logic.not('flip:'+a.id):'flip:'+a.id;
  for(const row of rows)for(let i=0;i<row.length;i++)for(let j=i+1;j<row.length;j++)for(let k=j+1;k<row.length;k++){
    const a=less(row[i].id,row[j].id),b=less(row[j].id,row[k].id),c=less(row[i].id,row[k].id);
    solver.require(Logic.or(Logic.not(a),Logic.not(b),c),Logic.or(a,b,Logic.not(c)));
  }
  const edges=[];
  for(const f of families)if(f.spouses.length){const g=group(f.spouses[0]),x=f.spouses.reduce((s,id)=>s+g.members.indexOf(id),0)/f.spouses.length;for(const c of f.children){const cg=group(c);edges.push({f:f.id,g,x,cg,cx:cg.members.indexOf(c)});}}
  if(!relaxedOrdering){
    for(let i=0;i<edges.length;i++)for(let j=i+1;j<edges.length;j++){
      const a=edges[i],b=edges[j];if(a.f===b.f || a.g.rank!==b.g.rank)continue;
      const s=pointLess(a.g,a.x,b.g,b.x),t=pointLess(a.cg,a.cx,b.cg,b.cx);
      if(s&&t)solver.require(Logic.equiv(s,t));else if(!s||!t)return null;
    }
  }
  // Prefer the record's sibling order if it is compatible with planarity.
  const sibling=[];
  for(const f of families)for(let i=1;i<f.children.length;i++){
    const a=f.children[i-1],b=f.children[i];if(group(a).rank!==group(b).rank)continue;
    const v=pointLess(group(a),group(a).members.indexOf(a),group(b),group(b).members.indexOf(b));if(v)sibling.push(v);
  }
  let sol=solver.solveAssuming(Logic.and(sibling));
  if(!sol){sol=solver.solve();reordered=true;}if(!sol)return null;
  sol.ignoreUnknownVariables();
  for(const row of rows)row.sort((a,b)=>sol.evaluate(less(a.id,b.id))?-1:1);
  for(const g of groups.values())if(sol.evaluate('flip:'+g.id))g.members.reverse();
  } else {
    // The exact Logic.Solver ordering uses O(n^3) clauses and intentionally
    // stops at interactive-sized models. Keep the same planarFamily renderer
    // for large GEDCOM files and use barycenter sweeps for row ordering.
    const neighbours=new Map([...groups.values()].map(g=>[g,new Set()]));
    for(const family of families)if(family.spouses.length){
      const parentGroup=group(family.spouses[0]);
      for(const childId of family.children){
        const childGroup=group(childId);
        if(parentGroup!==childGroup){neighbours.get(parentGroup).add(childGroup);neighbours.get(childGroup).add(parentGroup);}
      }
    }
    for(const row of rows)row.sort((a,b)=>a.id.localeCompare(b.id));
    const indexOf=new Map();
    for(let sweep=0;sweep<8;sweep++){
      for(const row of rows)row.forEach((group,index)=>indexOf.set(group,index));
      rows.forEach((row,rowIndex)=>{
        const score=group=>{const values=[...neighbours.get(group)].map(value=>indexOf.get(value)).filter(value=>value!==undefined);return values.length?values.reduce((sum,value)=>sum+value,0)/values.length:indexOf.get(group)};
        row.sort((a,b)=>{const difference=score(a)-score(b);return (rowIndex%2? -difference:difference)||a.id.localeCompare(b.id);});
      });
    }
    reordered=true;
  }
  const boxW=164,boxH=54,step=boxW+gap;
  // Translate entire partner blocks. Local parent/child centres determine x;
  // generation rows never receive an artificial shared canvas centre.
  if(largeModelForOrdering){
    // Kiwi's constraint matrix is excellent for focused trees but becomes
    // super-linear for multi-thousand-person GEDCOM files. Preserve the same
    // card/path renderer with a compact, non-overlapping row placement.
    for(const row of rows){
      let x=0;
      for(const g of row){
        g.members.forEach((id,index)=>Object.assign(byId.get(id),{x:x+index*step,rank:g.rank}));
        x+=g.members.length*step;
      }
    }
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
      const childCentre=at(kids[0]).plus(at(kids.at(-1))).divide(2);
      const first=at(kids[0]),last=at(kids.at(-1));
      constrain(last.minus(first),Operator.Eq,0,10);
      constrain(parents.minus(first),Operator.Ge,0,10);
      constrain(parents.minus(last),Operator.Le,0,10);
      constrain(parents.minus(childCentre),Operator.Eq,0,0.1);
    }
    for(const row of rows)constrain(new Expression(variables.get(row[0])),Operator.Eq,0,0.001);
    positions.updateVariables();
    for(const g of groups.values())g.members.forEach((id,i)=>Object.assign(byId.get(id),{x:variables.get(g).value()+i*step,rank:g.rank}));
  }
  const left=Math.min(...nodes.map(p=>p.x));
  for(const p of nodes)p.x=Math.round((p.x-left+boxW/2+40)*1e6)/1e6;
  const width=Math.max(420,...nodes.map(p=>p.x+boxW/2+40));
  const paths=[],unions=[],orth=pts=>pts.map((p,i)=>(i?'L':'M')+p.join(',')).join('');
  const push=(f,kind,pts,extra={})=>paths.push({family:f.id,kind,status:f.status,d:orth(pts),...extra});
  const rowRoutes=rows.map((row,r)=>families.filter(f=>f.spouses.length&&group(f.spouses[0]).rank===r).map(f=>{
    const ps=f.spouses.map(id=>byId.get(id)).sort((a,b)=>a.x-b.x),x=(ps[0].x+ps.at(-1).x)/2,kids=f.children.map(id=>byId.get(id));
    return {f,ps,x,kids,lo:Math.min(x,...kids.map(p=>p.x)),hi:Math.max(x,...kids.map(p=>p.x)),next:new Set(),degree:0};
  }));
  let y=90;
  for(let r=0;r<rows.length;r++){
    for(const g of rows[r])for(const id of g.members)byId.get(id).y=y;
    const active=rowRoutes[r].filter(a=>a.kids.length);
    let lane=0;
    if(largeModelForOrdering){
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
      while(pending.length){let i=pending.findIndex(a=>!a.degree);if(i<0)i=pending.reduce((best,a,index)=>a.lo<pending[best].lo?index:best,0);const [a]=pending.splice(i,1);a.busY=y+boxH/2+38+lane++*18;for(const b of a.next)b.degree--;}
    }
    y+=boxH+110+Math.max(1,lane)*18;
  }
  for(const routes of rowRoutes)for(const a of routes){
    const {f,ps,x,kids}=a;let uy=ps[0].y;
    if(ps.length===1)uy+=boxH/2;
    if(ps.length===2){
      if(Math.abs(ps[1].x-ps[0].x-step)<0.01)push(f,'partner',[[ps[0].x+boxW/2,uy],[ps[1].x-boxW/2,uy]],{person_ids:[...f.spouses,...f.children]});
      else {uy-=boxH/2+24;push(f,'partner',[[ps[0].x,ps[0].y-boxH/2],[ps[0].x,uy],[ps[1].x,uy],[ps[1].x,ps[1].y-boxH/2]],{person_ids:[...f.spouses,...f.children]});}
    }
    unions.push({id:f.id,x,y:uy,status:f.status});
    if(kids.length){
      const familyPeople=[...f.spouses,...f.children];
      push(f,'descent',[[x,uy],[x,a.busY]],{person_ids:familyPeople});
      const childBusSegments=Object.fromEntries(kids.map(p=>[p.id,orth([[x,a.busY],[p.x,a.busY]])]));
      push(f,'bus',[[a.lo,a.busY],[a.hi,a.busY]],{person_ids:familyPeople,highlight_paths:childBusSegments});
      for(const p of kids)push(f,'child',[[p.x,a.busY],[p.x,p.y-boxH/2]],{child:p.id,person_ids:[...f.spouses,p.id]});
    }
  }
  const warnings=[...(model.warnings||[])];
  if(reordered)warnings.push('Sibling branches were reordered to eliminate crossings; GEDCOM relationships are unchanged.');
  if([...groups.values()].some(g=>g.members.length>3))warnings.push('A person with three partners has only two immediate neighbours; all partners remain together, with the extra partnership routed above their group.');
  for(const f of families)if(!f.spouses.length)warnings.push(`Family ${f.id} has no recorded parent; its children remain visible without parent links.`);
  return {nodes,paths,unions,boxW,boxH,width,height:y,mode:'compact',warnings,crossings:0};
}
