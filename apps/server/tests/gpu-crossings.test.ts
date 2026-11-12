import { describe, expect, test } from "bun:test";
import { CrossingAccelerator, createCrossingAccelerator, verifyCrossingDevice } from "../src/gpu/crossing-accelerator";
import type { AbstractEdge } from "../src/gpu/opencl-crossings";
// @ts-ignore - shared plain ESM scorer
import { countAbstractCrossings } from "../../web/src/layout/family-graph-engine/abstract-crossings.mjs";

const edges = (n=128): AbstractEdge[] => Array.from({length:n},(_,i)=>({
  rank:i%4,family:i,parentGroup:i,childGroup:i+n,parentX:(i*397)%1009,childX:(i*733)%1013,
}));
function fakeDevice(score = (items: AbstractEdge[], focus: Set<unknown> | null = null): number | undefined => countAbstractCrossings(items,focus)) {
  let calls=0, closed=0;
  return {deviceName:"Test GPU",score:(items: AbstractEdge[],focus: Set<unknown> | null = null)=>{calls++;return score(items,focus);},close:()=>{closed++;},
    calls:()=>calls,closed:()=>closed};
}

describe("GPU scoring with exact CPU fallback", () => {
  test("keeps CPU-only operation independent of OpenCL availability", async () => {
    const scorer=await createCrossingAccelerator({mode:"off"});
    expect(scorer.score(edges())).toBe(countAbstractCrossings(edges()));
    expect(scorer.getMetrics()).toMatchObject({mode:"off",gpuCalls:0,cpuCalls:1});
    scorer.close();
  });
  test("validates GPU scores and resets job metrics without losing the warm device", () => {
    const device=fakeDevice(), scorer=new CrossingAccelerator(device,"on");
    const input=edges(),focus=new Set([1,2,5]);
    expect(scorer.score(input,focus)).toBe(countAbstractCrossings(input,focus));
    expect(scorer.score(input,focus)).toBe(countAbstractCrossings(input,focus));
    expect(scorer.getMetrics()).toMatchObject({gpuCalls:2,cpuCalls:1,device:"Test GPU"});
    scorer.beginJob();
    expect(scorer.getMetrics()).toMatchObject({gpuCalls:0,cpuCalls:0});
    scorer.close();expect(device.closed()).toBe(1);
  });
  test("keeps expensive transfers out of subsequent cheap focused scores", () => {
    let clock=0;
    const device=fakeDevice((input,focus)=>{clock+=100;return countAbstractCrossings(input,focus);});
    const scorer=new CrossingAccelerator(device,"auto",undefined,()=>clock++);
    const input=edges(), focus=new Set([1,2,5]);
    for(let i=0;i<5;i++) expect(scorer.score(input,focus)).toBe(countAbstractCrossings(input,focus));
    expect(device.calls()).toBe(1);
    // Full scores still use the GPU; policy changes never change the score.
    expect(scorer.score(input)).toBe(countAbstractCrossings(input));
    expect(device.calls()).toBe(2);
    scorer.close();
  });
  test("uses CPU for small automatic workloads", () => {
    const device=fakeDevice(),scorer=new CrossingAccelerator(device,"auto");
    expect(scorer.score(edges(12))).toBe(countAbstractCrossings(edges(12)));
    expect(device.calls()).toBe(0);scorer.close();
  });
  for(const failure of ["error","invalid result","different result"]){
    test(`disables a GPU after ${failure} and returns the correct CPU result`, () => {
      const device=fakeDevice(input=>{if(failure==="error")throw new Error("device lost");return failure==="invalid result" ? -1 : countAbstractCrossings(input)+1;});
      const scorer=new CrossingAccelerator(device,"on"),input=edges();
      expect(scorer.score(input)).toBe(countAbstractCrossings(input));
      expect(scorer.score(input)).toBe(countAbstractCrossings(input));
      expect(device.calls()).toBe(1);expect(device.closed()).toBe(1);
      expect(scorer.getMetrics().fallbackReason).toBeDefined();
    });
  }
  test("rejects precision errors before enabling a device", () => {
    expect(()=>verifyCrossingDevice(fakeDevice())).not.toThrow();
    expect(()=>verifyCrossingDevice(fakeDevice(()=>-1))).toThrow("self-test");
  });
  test("falls back for unsupported inputs without poisoning later requests", () => {
    const device=fakeDevice(()=>undefined),scorer=new CrossingAccelerator(device,"on"),input=edges();
    expect(scorer.score(input)).toBe(countAbstractCrossings(input));
    expect(scorer.getMetrics().gpuCalls).toBe(0);
    expect(device.closed()).toBe(0);scorer.close();
  });
});

describe.skipIf(process.env.GEDFLOW_TEST_GPU !== "1")("real OpenCL GPU parity", () => {
  test("automatically falls back when the requested GPU is unavailable", async () => {
    const scorer=await createCrossingAccelerator({mode:"auto",device:"__gedflow_absent_device__"});
    try {
      expect(scorer.getMetrics().device).toBeUndefined();
      expect(scorer.getMetrics().fallbackReason).toContain("No matching");
      expect(scorer.score(edges())).toBe(countAbstractCrossings(edges()));
    } finally {scorer.close();}
  });
  test("matches binary64 CPU scores, exclusions, focused scores and buffer resizing", async () => {
    const {OpenClCrossings}=await import("../src/gpu/opencl-crossings");
    const gpu=new OpenClCrossings(process.env.GEDFLOW_LAYOUT_GPU_DEVICE || "");
    try {
      verifyCrossingDevice(gpu);
      for(const n of [2,128,1024,256,4096,3,2048]){
        const input=edges(n),focus=new Set(input.filter((_,index)=>index%7===0).map(edge=>edge.parentGroup));
        for(const selected of [null,focus,new Set(),new Set(input.map(edge=>edge.childGroup))]){
          expect(gpu.score(input,selected)).toBe(countAbstractCrossings(input,selected));
        }
      }
      const input=edges();input[0]!.parentX=Number.NaN;
      expect(gpu.score(input)).toBeUndefined();
      expect(gpu.score(edges())).toBe(countAbstractCrossings(edges()));
    } finally {gpu.close();}
  });
});
