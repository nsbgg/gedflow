import { dlopen, FFIType as T, ptr } from "bun:ffi";
import { join } from "node:path";

export type AbstractEdge = {
  rank: number; family: unknown; parentGroup: unknown; childGroup: unknown;
  parentX: number; childX: number;
};

// No relaxed/fast math: preserve JavaScript's binary64 subtraction/product,
// including underflow, coincident anchors and signed zero. Only integer counts
// are reduced on the CPU; no coordinates or floating-point sums are changed.
const source = `
#pragma OPENCL EXTENSION cl_khr_fp64 : enable
#pragma OPENCL FP_CONTRACT OFF
__kernel void crossings(__global const uchar *input, __global uint *output, const uint n) {
  const uint i = get_global_id(0);
  if (i >= n) return;
  __global const double *xy = (__global const double *)input;
  __global const int *m = (__global const int *)(input + n * 16);
  uint count = 0;
  for (uint j = i + 1; j < (uint)m[i * 5 + 3]; ++j) {
    if (!(m[i * 5 + 4] || m[j * 5 + 4])) continue;
    if (m[i * 5] == m[j * 5] || m[i * 5 + 1] == m[j * 5 + 1] || m[i * 5 + 2] == m[j * 5 + 2]) continue;
    const double dx = xy[i * 2] - xy[j * 2];
    const double dy = xy[i * 2 + 1] - xy[j * 2 + 1];
    count += dx * dy < 0.0;
  }
  output[i] = count;
}
`;

function loadOpenCl() {
  if (process.arch !== "x64" && process.arch !== "arm64") throw new Error("OpenCL acceleration requires a 64-bit runtime");
  // On Windows resolve only the system loader, never a DLL in the project/CWD.
  const library = process.platform === "win32"
    ? join(process.env.SystemRoot || "C:/Windows", "System32", "OpenCL.dll")
    : process.platform === "darwin" ? "/System/Library/Frameworks/OpenCL.framework/OpenCL" : "libOpenCL.so.1";
  return dlopen(library, {
    clGetPlatformIDs: { args: [T.u32,T.ptr,T.ptr], returns:T.i32 },
    clGetDeviceIDs: { args:[T.ptr,T.u64,T.u32,T.ptr,T.ptr], returns:T.i32 },
    clGetDeviceInfo: { args:[T.ptr,T.u32,T.u64,T.ptr,T.ptr], returns:T.i32 },
    clCreateContext: { args:[T.ptr,T.u32,T.ptr,T.ptr,T.ptr,T.ptr], returns:T.ptr },
    clCreateCommandQueue: { args:[T.ptr,T.ptr,T.u64,T.ptr], returns:T.ptr },
    clCreateProgramWithSource: { args:[T.ptr,T.u32,T.ptr,T.ptr,T.ptr], returns:T.ptr },
    clBuildProgram: { args:[T.ptr,T.u32,T.ptr,T.ptr,T.ptr,T.ptr], returns:T.i32 },
    clGetProgramBuildInfo: { args:[T.ptr,T.ptr,T.u32,T.u64,T.ptr,T.ptr], returns:T.i32 },
    clCreateKernel: { args:[T.ptr,T.ptr,T.ptr], returns:T.ptr },
    clCreateBuffer: { args:[T.ptr,T.u64,T.u64,T.ptr,T.ptr], returns:T.ptr },
    clSetKernelArg: { args:[T.ptr,T.u32,T.u64,T.ptr], returns:T.i32 },
    clEnqueueWriteBuffer: { args:[T.ptr,T.ptr,T.u32,T.u64,T.u64,T.ptr,T.u32,T.ptr,T.ptr], returns:T.i32 },
    clEnqueueNDRangeKernel: { args:[T.ptr,T.ptr,T.u32,T.ptr,T.ptr,T.ptr,T.u32,T.ptr,T.ptr], returns:T.i32 },
    clEnqueueReadBuffer: { args:[T.ptr,T.ptr,T.u32,T.u64,T.u64,T.ptr,T.u32,T.ptr,T.ptr], returns:T.i32 },
    clFinish: { args:[T.ptr], returns:T.i32 },
    clReleaseMemObject: { args:[T.ptr], returns:T.i32 },
    clReleaseKernel: { args:[T.ptr], returns:T.i32 },
    clReleaseProgram: { args:[T.ptr], returns:T.i32 },
    clReleaseCommandQueue: { args:[T.ptr], returns:T.i32 },
    clReleaseContext: { args:[T.ptr], returns:T.i32 },
  });
}
type Handle = ReturnType<ReturnType<typeof loadOpenCl>["symbols"]["clCreateContext"]>;
const check = (code: number, operation: string) => { if (code !== 0) throw new Error(`${operation} failed (${code})`); };

/** One context/queue per backend worker. No browser code imports this module. */
export class OpenClCrossings {
  private library = loadOpenCl();
  private cl = this.library.symbols;
  private context: Handle = null;
  private queue: Handle = null;
  private program: Handle = null;
  private kernel: Handle = null;
  private input: Handle = null;
  private output: Handle = null;
  private host = new Uint8Array(0);
  private counts = new Uint32Array(0);
  private error = new Int32Array(1);
  private size = new BigUint64Array(1);
  private scalar = new Uint32Array(1);
  private closed = false;
  readonly deviceName: string;

  constructor(deviceFilter = "") {
    try {
      const count = new Uint32Array(1);
      check(this.cl.clGetPlatformIDs(0,null,ptr(count)), "OpenCL discovery");
      if (!count[0] || count[0] > 64) throw new Error("No OpenCL platforms available");
      const platforms = new BigUint64Array(count[0]);
      check(this.cl.clGetPlatformIDs(count[0],ptr(platforms),null), "OpenCL platforms");
      const candidates: Array<{id:Handle;name:string;discrete:boolean;units:number}> = [];
      for (const platform of platforms) {
        const n = new Uint32Array(1);
        // GPU devices only; never misreport an OpenCL CPU device as GPU work.
        if (this.cl.clGetDeviceIDs(Number(platform),4n,0,null,ptr(n)) !== 0 || !n[0] || n[0] > 64) continue;
        const devices = new BigUint64Array(n[0]);
        check(this.cl.clGetDeviceIDs(Number(platform),4n,n[0],ptr(devices),null), "OpenCL devices");
        for (const raw of devices) {
          const id = Number(raw) as Handle;
          const text = new Uint8Array(4096), fp = new BigUint64Array(1), unified = new Uint32Array(1), units = new Uint32Array(1);
          check(this.cl.clGetDeviceInfo(id,0x102b,text.byteLength,ptr(text),null), "GPU name");
          const name = new TextDecoder().decode(text).split("\0")[0]!;
          if (!name.toLowerCase().includes(deviceFilter.toLowerCase())) continue;
          if (this.cl.clGetDeviceInfo(id,0x1032,8,ptr(fp),null) !== 0 || (fp[0]! & 7n) !== 7n) continue;
          check(this.cl.clGetDeviceInfo(id,0x1035,4,ptr(unified),null), "GPU memory type");
          check(this.cl.clGetDeviceInfo(id,0x1002,4,ptr(units),null), "GPU compute units");
          candidates.push({id,name,discrete:unified[0] === 0,units:units[0]!});
        }
      }
      candidates.sort((a,b)=>Number(b.discrete)-Number(a.discrete) || b.units-a.units);
      const device = candidates[0];
      if (!device) throw new Error("No matching OpenCL GPU with IEEE binary64/denormal support");
      this.deviceName = device.name;
      const ids = new BigUint64Array([BigInt(device.id!)]);
      this.context = this.cl.clCreateContext(null,1,ptr(ids),null,null,ptr(this.error)); this.created(this.context,"GPU context");
      this.queue = this.cl.clCreateCommandQueue(this.context,device.id,0n,ptr(this.error)); this.created(this.queue,"GPU queue");
      const bytes = new TextEncoder().encode(source+"\0"), strings = new BigUint64Array([BigInt(ptr(bytes))]);
      this.program = this.cl.clCreateProgramWithSource(this.context,1,ptr(strings),null,ptr(this.error)); this.created(this.program,"GPU program");
      const options = new TextEncoder().encode("-cl-std=CL1.2\0");
      const built = this.cl.clBuildProgram(this.program,1,ptr(ids),ptr(options),null,null);
      if (built !== 0) {
        const log = new Uint8Array(8192);
        this.cl.clGetProgramBuildInfo(this.program,device.id,0x1183,log.byteLength,ptr(log),null);
        throw new Error(`GPU kernel compilation failed: ${new TextDecoder().decode(log).split("\0")[0]?.slice(0,1000)}`);
      }
      const name = new TextEncoder().encode("crossings\0");
      this.kernel = this.cl.clCreateKernel(this.program,ptr(name),ptr(this.error)); this.created(this.kernel,"GPU kernel");
    } catch (error) { this.close(); throw error; }
  }

  private created(handle: Handle, name: string) {
    check(this.error[0]!,name);
    if (!handle) throw new Error(`${name} returned no resource`);
  }

  /** Undefined means unsupported input: the caller must use its exact CPU path. */
  score(edges: AbstractEdge[], focus: Set<unknown> | null = null): number | undefined {
    if (this.closed) throw new Error("GPU context is closed");
    const n = edges.length;
    if (n < 2 || (focus && focus.size === 0)) return 0;
    if (n > 20_000 || edges.some(edge => !Number.isFinite(edge.rank) || !Number.isFinite(edge.parentX) || !Number.isFinite(edge.childX)
      || [edge.family,edge.parentGroup,edge.childGroup].some(value=>typeof value === "number" && Number.isNaN(value)))) return undefined;
    if (n > this.counts.length) {
      this.cl.clFinish(this.queue);
      if (this.input) this.cl.clReleaseMemObject(this.input);
      if (this.output) this.cl.clReleaseMemObject(this.output);
      this.input = null; this.output = null;
      const capacity = 2 ** Math.ceil(Math.log2(n));
      this.host = new Uint8Array(capacity*36); this.counts = new Uint32Array(capacity);
      this.input = this.cl.clCreateBuffer(this.context,4n,this.host.byteLength,null,ptr(this.error)); this.created(this.input,"GPU input buffer");
      this.output = this.cl.clCreateBuffer(this.context,2n,this.counts.byteLength,null,ptr(this.error)); this.created(this.output,"GPU count buffer");
      const input = new BigUint64Array([BigInt(this.input!)]), output = new BigUint64Array([BigInt(this.output!)]);
      check(this.cl.clSetKernelArg(this.kernel,0,8,ptr(input)),"GPU input argument");
      check(this.cl.clSetKernelArg(this.kernel,1,8,ptr(output)),"GPU output argument");
    }
    const xy = new Float64Array(this.host.buffer,0,n*2), meta = new Int32Array(this.host.buffer,n*16,n*5);
    const byRank = new Map<number,AbstractEdge[]>(), families = new Map<unknown,number>(), groups = new Map<unknown,number>();
    const id = (map: Map<unknown,number>, value: unknown) => {
      let result = map.get(value);
      if (result === undefined) { result = map.size; map.set(value,result); }
      return result;
    };
    for (const edge of edges) { let row = byRank.get(edge.rank); if (!row) byRank.set(edge.rank,row=[]); row.push(edge); }
    let index = 0;
    for (const row of byRank.values()) {
      const end = index+row.length;
      for (const edge of row) {
        xy[index*2] = edge.parentX; xy[index*2+1] = edge.childX;
        meta[index*5] = id(families,edge.family); meta[index*5+1] = id(groups,edge.parentGroup); meta[index*5+2] = id(groups,edge.childGroup);
        meta[index*5+3] = end; meta[index*5+4] = !focus || focus.has(edge.parentGroup) || focus.has(edge.childGroup) ? 1 : 0;
        index++;
      }
    }
    this.scalar[0] = n; this.size[0] = BigInt(Math.ceil(n/64)*64);
    check(this.cl.clSetKernelArg(this.kernel,2,4,ptr(this.scalar)),"GPU count argument");
    // Host storage remains alive and unchanged until the blocking read finishes.
    check(this.cl.clEnqueueWriteBuffer(this.queue,this.input,0,0,n*36,ptr(this.host),0,null,null),"GPU upload");
    check(this.cl.clEnqueueNDRangeKernel(this.queue,this.kernel,1,null,ptr(this.size),null,0,null,null),"GPU execution");
    check(this.cl.clEnqueueReadBuffer(this.queue,this.output,1,0,n*4,ptr(this.counts),0,null,null),"GPU download");
    let count = 0;
    for (let i=0;i<n;i++) count += this.counts[i]!;
    return count;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.queue) this.cl.clFinish(this.queue);
    if (this.output) this.cl.clReleaseMemObject(this.output);
    if (this.input) this.cl.clReleaseMemObject(this.input);
    if (this.kernel) this.cl.clReleaseKernel(this.kernel);
    if (this.program) this.cl.clReleaseProgram(this.program);
    if (this.queue) this.cl.clReleaseCommandQueue(this.queue);
    if (this.context) this.cl.clReleaseContext(this.context);
    this.library.close();
  }
}
