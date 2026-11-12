import type { AbstractEdge, OpenClCrossings } from "./opencl-crossings";
// @ts-ignore - the shared deterministic scorer is plain ESM JavaScript.
import { countAbstractCrossings } from "../../../web/src/layout/family-graph-engine/abstract-crossings.mjs";

export type GpuMode = "auto" | "on" | "off";
export type GpuMetrics = { mode: GpuMode; device?: string; gpuCalls: number; cpuCalls: number; fallbackReason?: string };
type Device = Pick<OpenClCrossings,"score"|"close"|"deviceName">;
type Policy = { calls: number; useGpu: boolean };

/** Per-worker controller. Timings select an execution device, never a search decision. */
export class CrossingAccelerator {
  private policies = new Map<string,Policy>();
  private failed = false;
  private metrics: GpuMetrics;
  constructor(private device: Device | undefined, readonly mode: GpuMode, reason?: string, private now = () => performance.now()) {
    this.metrics = {mode,device:device?.deviceName,gpuCalls:0,cpuCalls:0,...(reason?{fallbackReason:reason}:{})};
  }

  beginJob() { this.metrics = {...this.metrics,gpuCalls:0,cpuCalls:0}; }
  getMetrics(): GpuMetrics { return {...this.metrics}; }

  score = (edges: AbstractEdge[], focus: Set<unknown> | null = null): number => {
    const cpu = () => { this.metrics.cpuCalls++; return countAbstractCrossings(edges,focus); };
    if (!this.device || this.failed || this.mode === "off" || (this.mode === "auto" && edges.length < 128)) return cpu();
    // Full scores run on GPU. Focused incremental scores can be much cheaper
    // on CPU: measure their actual end-to-end upload/compute/download cost.
    const key = `${Math.floor(edges.length/128)}:${focus ? Math.ceil(Math.log2(focus.size+1)) : "all"}`;
    const policy = this.policies.get(key);
    const validate = !policy || policy.calls % 4096 === 0;
    if (policy) policy.calls++;
    if (this.mode === "auto" && focus && policy && !policy.useGpu && !validate) return cpu();
    try {
      const start = this.now();
      const result = this.device.score(edges,focus);
      const gpuMs = this.now()-start;
      if (result === undefined) return cpu();
      this.metrics.gpuCalls++;
      if (!Number.isSafeInteger(result) || result < 0) throw new Error("GPU returned an invalid crossing count");
      if (validate) {
        const cpuStart = this.now(), expected = cpu(), cpuMs = this.now()-cpuStart;
        if (expected !== result) throw new Error("GPU/CPU crossing verification failed");
        // Bounded policies avoid retaining graph data or unbounded input keys.
        if (this.policies.size >= 512) this.policies.clear();
        this.policies.set(key,{calls:1,useGpu:gpuMs < cpuMs*0.9});
      }
      return result;
    } catch (error) {
      this.failed = true;
      this.metrics.fallbackReason = error instanceof Error ? error.message : "GPU unavailable";
      this.device.close();
      console.warn("Layout GPU disabled; using exact CPU scoring:",this.metrics.fallbackReason);
      return cpu();
    }
  };

  close() { this.device?.close(); this.failed = true; }
}

/** Verify precision/exclusions on the selected real device before enabling it. */
export function verifyCrossingDevice(device: Device) {
  let seed = 0x6492d1;
  const random = () => ((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const coordinates = [-0,0,Number.MIN_VALUE,-Number.MIN_VALUE,1e-200,-1e-200,1e150,-1e150,
    Number.MAX_VALUE,-Number.MAX_VALUE,1,1+Number.EPSILON,-1];
  for (let sample=0;sample<24;sample++) {
    const groups = Array.from({length:12},()=>({}));
    const edges = Array.from({length:16+sample*2},()=>({
      rank:Math.floor(random()*3),family:Math.floor(random()*9),
      parentGroup:groups[Math.floor(random()*12)],childGroup:groups[Math.floor(random()*12)],
      parentX:coordinates[Math.floor(random()*coordinates.length)]!,childX:coordinates[Math.floor(random()*coordinates.length)]!,
    }));
    for (const focus of [null,new Set(groups.filter(()=>random()<0.3)),new Set()]) {
      if (device.score(edges,focus) !== countAbstractCrossings(edges,focus)) throw new Error("GPU binary64 self-test failed");
    }
  }
}

export async function createCrossingAccelerator(config: {mode?: string;device?: string} = {}) {
  const value = config.mode ?? process.env.GEDFLOW_LAYOUT_GPU ?? "auto";
  const mode: GpuMode = value === "on" || value === "auto" ? value : "off";
  if (mode === "off") return new CrossingAccelerator(undefined,mode,value === "off" ? undefined : "Invalid GPU mode");
  let device: OpenClCrossings | undefined;
  try {
    const {OpenClCrossings} = await import("./opencl-crossings");
    device = new OpenClCrossings(config.device ?? process.env.GEDFLOW_LAYOUT_GPU_DEVICE ?? "");
    verifyCrossingDevice(device);
    console.info(`Layout GPU enabled: ${device.deviceName} (OpenCL binary64, ${mode})`);
    return new CrossingAccelerator(device,mode);
  } catch (error) {
    device?.close();
    const reason = error instanceof Error ? error.message : "GPU unavailable";
    console.info("Layout uses CPU:",reason);
    return new CrossingAccelerator(undefined,mode,reason);
  }
}
