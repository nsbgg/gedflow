import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useState } from 'react';
import { ResearchGeocoding } from '../src/components/research-geocoding';
import { applyVitalPlaceCoordinates } from '../src/utils/research-geocoding';
import { collectResearchPlaces } from '../src/utils/research-geography';
import { saveGuestTree, loadGuestTree, deleteGuestTree, updateGuestTreeData } from '../src/storage/guest-tree';
import type { Data } from '../src/types/data';

export async function checkAutomaticGeocoding() {
  const host = document.createElement('div'); host.className = 'account-page research-page'; document.body.append(host);
  const root = createRoot(host);
  const originalFetch = window.fetch;
  const cacheBefore = localStorage.getItem('gedflow-place-search-de-v3');
  const calls: string[] = [];
  let latest: Data = [];
  let changes = 0;
  const suffix = Date.now();
  const birth = `QA Birth ${suffix}`, death = `QA Death ${suffix}`, ambiguous = `QA Ambiguous ${suffix}`;
  const waitFor = async (condition: () => boolean, message: string) => {
    const deadline = Date.now() + 4000;
    while (!condition() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    if (!condition()) throw new Error(message);
  };
  const initial: Data = [{ id: 'qa', data: { gender: 'U', birthPlace: birth, deathPlace: death, notes: ['preserve'] }, rels: { parents: [], spouses: [], children: [] } },
    { id: 'qa2', data: { gender: 'U', birthPlace: birth, deathPlace: ambiguous }, rels: { parents: [], spouses: [], children: [] } }];
  function Harness({ enabled }: { enabled: boolean }) {
    const [data, setData] = useState(initial);
    latest = data;
    return <ResearchGeocoding data={data} enabled={enabled} onResolve={async (place, result) => { changes++; setData(previous => applyVitalPlaceCoordinates(previous, place, result)); }} />;
  }
  window.fetch = async (input, init) => {
    const url = new URL(String(input), location.href);
    if (!url.pathname.endsWith('/geocoding.search')) return originalFetch(input, init);
    const { query } = JSON.parse(url.searchParams.get('input')!);
    calls.push(query);
    const results = [{ id: '1', label: 'Resolved place', lat: 52.52, lon: 13.405 }];
    if (query === ambiguous) results.push({ id: '2', label: 'Other place', lat: 48.85, lon: 2.35 });
    return new Response(JSON.stringify({ result: { data: results } }), { headers: { 'content-type': 'application/json' } });
  };
  try {
    flushSync(() => root.render(<Harness enabled={false} />));
    await new Promise(resolve => setTimeout(resolve, 40));
    if (calls.length) throw new Error('No requests allowed without map consent');
    flushSync(() => root.render(<Harness enabled />));
    await waitFor(() => Boolean(latest[0]?.data.birthLocation && latest[0]?.data.deathLocation), 'Birth and death coordinates must be assigned');
    await waitFor(() => !!host.querySelector('summary') && !host.textContent?.includes('Koordinaten werden gesucht:'), 'Ambiguous choices must be offered');
    if (changes !== 2 || calls.filter(query => query === birth).length !== 1) throw new Error('Repeated places must share one lookup/assignment');
    if (latest[1]?.data.deathLocation) throw new Error('Ambiguous location must not be assigned silently');
    if (host.querySelectorAll('[data-recommended=true]').length !== 1 || !host.textContent?.includes('Wahrscheinlichster Treffer')) throw new Error('The likely candidate needs an explicit visible label');
    if (collectResearchPlaces(latest, { notes: [], media: [] }).filter(point => point.coordinates).length !== 3) throw new Error('Resolved coordinates must reach map points');
    if (latest[0]?.data.notes[0] !== 'preserve') throw new Error('Unrelated data changed');
    flushSync(() => (host.querySelector('summary') as HTMLElement).click());
    flushSync(() => (host.querySelector('.research-geocoding-choice button') as HTMLButtonElement).click());
    await waitFor(() => Boolean(latest[1]?.data.deathLocation), 'Manual ambiguity selection must persist');
    if (changes !== 3) throw new Error('Selected location must be applied once');
    return ['Consent gate', 'Unique birth/death lookups', 'Repeated-place reuse', 'Map coordinates', 'Ambiguous choice', 'Metadata preserved'];
  } finally {
    flushSync(() => root.unmount()); host.remove(); window.fetch = originalFetch;
    if (cacheBefore === null) localStorage.removeItem('gedflow-place-search-de-v3'); else localStorage.setItem('gedflow-place-search-de-v3', cacheBefore);
  }
}

export async function checkAtomicGuestGeocoding() {
  if (await loadGuestTree()) throw new Error('Use an isolated browser context with no guest data.');
  const data: Data = [{ id: 'qa-storage', data: { gender: 'U', birthPlace: 'Berlin', notes: ['new edit'] }, rels: { parents: [], spouses: [], children: [] } }];
  try {
    await saveGuestTree(data, 'qa-storage', undefined, 'update_tree', 'Geocoding storage test');
    const saved = await updateGuestTreeData(latest => applyVitalPlaceCoordinates(latest, 'Berlin', { lat: 52.52, lon: 13.405 }));
    if (saved.data[0]?.data.notes[0] !== 'new edit' || saved.data[0]?.data.birthLocation.latitude !== 52.52) throw new Error('Atomic patch lost latest fields');
    const reread = await loadGuestTree();
    if (reread?.history?.at(-1)?.before[0]?.data.birthLocation || reread?.history?.at(-1)?.after[0]?.data.birthLocation.longitude !== 13.405) throw new Error('Coordinate change must be retained in guest history');
    const before = reread?.history?.length;
    await updateGuestTreeData(latest => applyVitalPlaceCoordinates(latest, 'Berlin', { lat: 1, lon: 2 }));
    if ((await loadGuestTree())?.history?.length !== before) throw new Error('Existing coordinates must not be overwritten');
    return ['Atomic guest data patch', 'Latest metadata retained', 'Guest history', 'Existing coordinates protected'];
  } finally { await deleteGuestTree(); }
}

export async function checkManualGeocoding(inspect?: () => Promise<void>) {
  const host = document.createElement('main'); host.className = 'account-page research-page'; document.body.append(host);
  const root = createRoot(host);
  const originalFetch = window.fetch;
  const cacheBefore = localStorage.getItem('gedflow-place-search-de-v3');
  const place = `Itapiranga, Santa Catarina, BRA QA${Date.now()}`;
  let latest: Data = [];
  let failSaving = false;
  const jumped: string[] = [];
  const initial: Data = ['one', 'two', 'three'].map((id,index) => ({id, data:{gender:'U',label:['Anna Beispiel','Bert Beispiel','Clara Beispiel'][index],birthPlace:place,birthday:index===0?'31 DEC 1900':index===1?'ABT 1950':'',...(index===0?{deathPlace:place,deathDate:'1978'}:{})},rels:{parents:[],spouses:[],children:[]}}));
  const waitFor = async (condition: () => boolean, message: string) => {
    const deadline = Date.now()+4000;
    while(!condition()&&Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,10));
    if(!condition()) throw new Error(message);
  };
  function Harness() { const [data,setData]=useState(initial); latest=data; return <ResearchGeocoding data={data} enabled onPersonSelect={id=>jumped.push(id)} onResolve={async (name,result)=>{if(failSaving)throw new Error('Speichern derzeit nicht möglich');setData(previous=>applyVitalPlaceCoordinates(previous,name,result));}} />; }
  window.fetch = async (input,init) => {
    const url=new URL(String(input),location.href); if(!url.pathname.endsWith('/geocoding.search'))return originalFetch(input,init);
    const {query}=JSON.parse(url.searchParams.get('input')!);
    return new Response(JSON.stringify({result:{data:query==='Itapiranga, Brasil'?[{id:'manual-result',label:'Itapiranga, Santa Catarina, Brasil',lat:-27.169,lon:-53.712}]:[]}}),{headers:{'content-type':'application/json'}});
  };
  const fill=(input:HTMLInputElement,value:string)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);flushSync(()=>input.dispatchEvent(new Event('input',{bubbles:true})));};
  try {
    flushSync(()=>root.render(<Harness/>));
    await waitFor(()=>!!host.querySelector('.research-geocoding-choice'),'Unresolved place must appear');
    flushSync(()=>(host.querySelector('summary') as HTMLElement).click());
    const edit=host.querySelector<HTMLButtonElement>('.research-geocoding-edit');
    if(!edit)throw new Error('Unresolved place must offer editing here');
    await inspect?.();
    if(!host.textContent?.includes('31.12.1900')||!host.textContent.includes('Tod · 1978')||!host.textContent.includes('ABT 1950'))throw new Error('Person dates and partial years are missing');
    flushSync(()=>(host.querySelector('.research-place-person') as HTMLButtonElement).click());
    if(jumped[0]!=='one')throw new Error('Person link selected the wrong person');
    flushSync(()=>edit.click());
    flushSync(()=>(host.querySelector('.research-place-resolution .research-reset-filters') as HTMLButtonElement).click());
    await waitFor(()=>document.activeElement?.classList.contains('research-geocoding-edit')===true,'Cancel must return focus to the edit action');
    flushSync(()=>(host.querySelector('.research-geocoding-edit') as HTMLButtonElement).click());
    const search=host.querySelector<HTMLInputElement>('[aria-label="Ort erneut suchen"]');
    if(!search)throw new Error('Manual place search is missing');
    fill(search,'Itapiranga, Brasil');
    flushSync(()=>search.form!.requestSubmit());
    await waitFor(()=>!!host.querySelector('.research-manual-place-results button'),'Edited search must return selectable results');
    if(latest.some(p=>p.data.birthLocation))throw new Error('Search must not silently save a result');
    fill(search,'Different place');
    if(host.querySelector('.research-manual-place-results button'))throw new Error('Changing the query must clear outdated results');
    fill(search,'Itapiranga, Brasil');flushSync(()=>search.form!.requestSubmit());
    await waitFor(()=>!!host.querySelector('.research-manual-place-results button'),'Repeated edited search must remain available');
    flushSync(()=>(host.querySelector('.research-manual-place-results button') as HTMLButtonElement).click());
    await waitFor(()=>latest.every(p=>p.data.birthLocation?.latitude===-27.169),'All matching records must receive coordinates');
    if(latest.some(p=>p.data.birthPlace!==place))throw new Error('Original place name was replaced');
    flushSync(()=>root.render(<Harness key="coordinates"/>));
    await waitFor(()=>!!host.querySelector('.research-geocoding-choice'),'Direct-entry case must appear');
    flushSync(()=>(host.querySelector('summary') as HTMLElement).click());
    flushSync(()=>(host.querySelector('.research-geocoding-edit') as HTMLButtonElement).click());
    flushSync(()=>(host.querySelector('.research-manual-coordinates summary') as HTMLElement).click());
    const lat=host.querySelector<HTMLInputElement>('[aria-label="Breitengrad"]')!,lon=host.querySelector<HTMLInputElement>('[aria-label="Längengrad"]')!;
    fill(lat,'91');fill(lon,'-53.712');
    if(lat.form!.checkValidity())throw new Error('Out-of-range coordinates must be rejected');
    flushSync(()=>lat.form!.requestSubmit());
    if(latest.some(p=>p.data.birthLocation))throw new Error('Invalid position was saved');
    fill(lat,'-27.169');failSaving=true;
    flushSync(()=>lat.form!.requestSubmit());
    await waitFor(()=>host.textContent!.includes('Speichern derzeit nicht möglich'),'Save failure must be visible');
    if(!host.querySelector('.research-place-resolution')||lat.value!=='-27.169')throw new Error('Save failure lost the editor or coordinates');
    failSaving=false;flushSync(()=>lat.form!.requestSubmit());
    await waitFor(()=>latest.every(p=>p.data.birthLocation?.longitude===-53.712),'Direct coordinates must update all matches');
    if(latest.some(p=>p.data.birthPlace!==place))throw new Error('Direct entry changed original names');
    return ['Edit unresolved place here','Edited query remains separate','Explicit result selection','All matching records updated','Original names preserved','Direct coordinate entry','Invalid coordinates rejected','Failed save retains edits and supports retry'];
  } finally {flushSync(()=>root.unmount());host.remove();window.fetch=originalFetch;if(cacheBefore===null)localStorage.removeItem('gedflow-place-search-de-v3');else localStorage.setItem('gedflow-place-search-de-v3',cacheBefore);}
}

export async function checkHistoricalGeocoding() {
  const place='Baden, Kutschurgan, | Otscheretiwka, Lymanske, Rosdilna, UA-51';
  const host=document.createElement('main');host.className='account-page research-page';document.body.append(host);
  const root=createRoot(host),originalFetch=window.fetch,cacheBefore=localStorage.getItem('gedflow-place-search-de-v3');
  const queries:string[]=[];let latest:Data=[];let changes=0;
  function Harness(){const [data,setData]=useState<Data>([{id:'historical',data:{gender:'U',birthPlace:place},rels:{parents:[],spouses:[],children:[]}}]);latest=data;return <ResearchGeocoding data={data} enabled onResolve={async(name,result)=>{changes++;setData(previous=>applyVitalPlaceCoordinates(previous,name,result));}}/>;}
  window.fetch=async(input,init)=>{const url=new URL(String(input),location.href);if(!url.pathname.endsWith('/geocoding.search'))return originalFetch(input,init);const {query}=JSON.parse(url.searchParams.get('input')!);queries.push(query);return Response.json({result:{data:query==='Baden, Ukraine'?[{id:'historic-baden',label:'Baden, Rajon Rosdilna, Oblast Odessa, Ukraine',lat:46.7087013,lon:29.979911}]:[]}});};
  try {
    flushSync(()=>root.render(<Harness/>));
    const deadline=Date.now()+4000;while(!host.querySelector('.research-geocoding-result')&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
    if(!host.querySelector('.research-geocoding-result'))throw Error('Historical fallback was not offered');
    if(changes||latest[0]?.data.birthLocation)throw Error('Historical fallback was silently assigned');
    if(!host.textContent?.includes('Alternativer Treffer'))throw Error('Single alternative result was described as multiple matches');
    if(queries.at(-1)!=='Baden, Ukraine')throw Error('Historical settlement did not reuse the modern country');
    flushSync(()=>(host.querySelector('summary') as HTMLElement).click());
    flushSync(()=>(host.querySelector('.research-geocoding-result') as HTMLButtonElement).click());
    await new Promise(resolve=>setTimeout(resolve,20));
    if(changes!==1||latest[0]?.data.birthLocation?.latitude!==46.7087013||latest[0]?.data.birthPlace!==place)throw Error('Explicit historical selection must preserve the complete original place text');
    return ['Modern region-code lookup first','Historic settlement fallback','Explicit confirmation for alternative match','Original historical entry preserved'];
  }finally{flushSync(()=>root.unmount());host.remove();window.fetch=originalFetch;if(cacheBefore===null)localStorage.removeItem('gedflow-place-search-de-v3');else localStorage.setItem('gedflow-place-search-de-v3',cacheBefore);}
}
