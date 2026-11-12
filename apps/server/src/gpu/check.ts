import { OpenClCrossings } from "./opencl-crossings";
import { verifyCrossingDevice } from "./crossing-accelerator";
// @ts-ignore vendored plain JavaScript scorer
import { countAbstractCrossings } from "../../../web/src/layout/family-graph-engine/abstract-crossings.mjs";

let device: OpenClCrossings | undefined;
try {
  device = new OpenClCrossings(process.env.GEDFLOW_LAYOUT_GPU_DEVICE || "");
  verifyCrossingDevice(device);
  const samples = [];
  for (const n of [128,512,1024,4096]) {
    const edges = Array.from({length:n},(_,i)=>({rank:i%4,family:i,parentGroup:i,childGroup:i+n,parentX:(i*397)%1009,childX:(i*733)%1013}));
    for (let i=0;i<8;i++) { device.score(edges); countAbstractCrossings(edges); }
    const start = performance.now();
    for (let i=0;i<25;i++) countAbstractCrossings(edges);
    const cpuMs = (performance.now()-start)/25;
    const gpuStart = performance.now();
    for (let i=0;i<25;i++) device.score(edges);
    const gpuMs = (performance.now()-gpuStart)/25;
    if (device.score(edges) !== countAbstractCrossings(edges)) throw new Error("GPU score differs from CPU");
    samples.push({edges:n,cpuMs,gpuMs});
  }
  console.log(JSON.stringify({available:true,device:device.deviceName,precision:"binary64",selfTest:"passed",samples},null,2));
} catch (error) {
  console.log(JSON.stringify({available:false,reason:error instanceof Error ? error.message : "GPU unavailable",fallback:"CPU"}));
  process.exitCode = 1;
} finally { device?.close(); }
