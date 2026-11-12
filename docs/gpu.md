# Automatic backend GPU calculation

GPU-assisted layout is enabled by default (`GEDFLOW_LAYOUT_GPU=auto`). The
backend detects installed OpenCL GPU drivers, prefers a discrete GPU, compiles
a fixed crossing-count kernel and verifies its output against the existing CPU
implementation before enabling it. No CUDA toolkit, browser GPU or additional
package installation is required. The backend needs a 64-bit Bun runtime and
an OpenCL GPU driver with binary64, denormal and IEEE rounding support.

The OpenCL loader is resolved from the Windows system directory, the macOS
OpenCL framework or `libOpenCL.so.1` on Linux. Detection or compilation failures
leave the backend usable through the CPU path. Devices without the required
precision are skipped; the application never substitutes float32 math.

## Configuration

Set these variables in the backend environment and restart the backend:

| Variable | Default | Meaning |
| --- | --- | --- |
| `GEDFLOW_LAYOUT_GPU` | `auto` | Use the GPU for full abstract crossing scores from 128 edges; measure focused scores and keep cheap ones on CPU |
| `GEDFLOW_LAYOUT_GPU=on` | — | Use GPU scoring even for small workloads; may be slower because transfers synchronize with the CPU |
| `GEDFLOW_LAYOUT_GPU=off` | — | CPU-only scoring; no OpenCL library is loaded |
| `GEDFLOW_LAYOUT_GPU_DEVICE` | empty | Optional case-insensitive device-name filter, for example `NVIDIA` or `Intel` |

Without a filter, discrete devices are preferred over integrated devices, then
the device with more compute units is selected. A missing selected device
falls back to CPU. Restart after installing/changing a driver or attaching a
GPU. The existing bounded worker pool owns one persistent context per worker;
multiple layouts can execute independently.

## What runs on the GPU

The abstract edge-crossing score during deterministic row-order search runs on
the GPU. This search is used for graphs with at least 300 people. Tiny graphs,
SAT constraints, coordinate calculation, concrete path routing and the rest of
the algorithm continue on backend CPU workers. Search budgets, random sequence,
candidate order, coordinate arithmetic and final route geometry are unchanged
by the GPU scorer itself. The separately gated ancestor-first search and native
CPU contact counter are described in [layout-performance.md](./layout-performance.md).

The kernel uses the same binary64 subtraction/product comparison as JavaScript,
without fast math or fused contraction. It preserves shared-family/group
exclusions and focused-group selection. Counts are integers. Devices undergo
precision tests involving subnormals, underflow, signed zero, near-equal anchors
and large coordinates. New scoring workloads and periodic samples are checked
again against the CPU. A mismatch or driver error disables GPU scoring in that
worker and returns the CPU result for the same operation.

In automatic mode, focused incremental scores are timed including packing,
upload, execution and readback. If the GPU does not beat the CPU by at least
10%, subsequent scores of that workload class stay on CPU, with periodic
rechecks. These timings select only the execution device and never alter the
search's accepted/rejected proposals. A GPU therefore does not imply that every
part of every tree is faster.

`bun:ffi` provides the native driver interface and is an experimental Bun API.
No client-provided code, kernel source or library path is executed. The only
compiled kernel is the fixed source in the backend. GPU failures with normal
OpenCL error returns fall back to CPU; `off` provides an explicit rollback.

## Verify a machine

From `apps/server`:

```sh
bun run gpu:check
```

This prints the selected GPU, precision verification and end-to-end CPU/GPU
crossing-score timings for several graph sizes. A failed check exits nonzero;
the application itself still falls back to CPU when started normally.

From the repository root, run the hardware-independent tests:

```sh
bun run test:backend
```

To additionally exercise an actual GPU in PowerShell:

```powershell
$env:GEDFLOW_TEST_GPU = '1'
bun test apps/server/tests/gpu-crossings.test.ts
```

Set `GEDFLOW_LAYOUT_GPU_DEVICE=Intel` or `NVIDIA` to check a particular device.
Real-device tests are skipped by default so CI does not require a GPU.

The backend logs `Layout GPU enabled: <device> (OpenCL binary64, auto)` after a
successful self-test. Each WebSocket `complete` response includes `compute`
metadata: mode, selected device, GPU/CPU abstract-score calls and an optional
fallback reason. Graph data and coordinates are unaffected by these diagnostics.
The direct GED benchmark captures this metadata in its output file. Use **Force
layout refresh** for browser measurements; a normal reload may use layout cache.

References: [OpenCL program compilation](https://registry.khronos.org/OpenCL/specs/unified/refpages/man/html/clBuildProgram.html),
[OpenCL kernel dispatch](https://registry.khronos.org/OpenCL/specs/unified/refpages/man/html/clEnqueueNDRangeKernel.html),
[Bun native FFI](https://bun.com/docs/runtime/ffi).
