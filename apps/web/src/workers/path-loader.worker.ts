const WIDTH = 131;
const HEIGHT = 214;
const PATH_LENGTH = 900;
const GAP_LENGTH = 1800;
const PATH = "M112.5 102.5C102.5 99.5 89.3564 100 75.5 124C70.9624 131.035 67.6446 137.496 63.4999 142.36C55.9999 151 48 151 43.5 151C29.5 151 10 136 10 111.5C10 71 34.5 62 75.5 67.5C109 70 121.5 58.5 121 41.5C120.5 24.5 113 18 99 18C81 18 75.5 34.5 75.5 51V171.5C75.5 190.5 68 199 55 199.5C43.5 199.5 30.8754 193.989 31.5 176.5C32 162.5 42.5 154 52.5 150";

let context: OffscreenCanvasRenderingContext2D | null = null;
let path: Path2D | null = null;
let frame = 0;
let startedAt = 0;
let lastProgress = 0;
let finishRequested = false;
let finishTarget = 1;

function render(timestamp: number) {
  if (!context || !path) return;
  if (!startedAt) startedAt = timestamp;

  const elapsed = Math.min(timestamp - startedAt, 2000);
  let progress = elapsed / 2000;
  if (finishRequested) {
    progress = Math.min(progress, finishTarget);
  }
  lastProgress = progress;
  const dashProgress = progress <= 0.5 ? progress * 2 : (1 - progress) * 2;
  const dashLength = dashProgress * PATH_LENGTH;
  const dashOffset = progress <= 0.5
    ? 0.2 * PATH_LENGTH * (1 - progress * 2)
    : -(progress - 0.5) * 2 * PATH_LENGTH;

  context.clearRect(0, 0, WIDTH, HEIGHT);
  context.save();
  context.lineWidth = 14;
  context.lineCap = progress === 0 || progress === 1 ? "butt" : "round";
  context.lineJoin = "round";
  context.strokeStyle = "#76AB1A";
  context.setLineDash([dashLength, GAP_LENGTH]);
  context.lineDashOffset = dashOffset;
  context.stroke(path);
  context.restore();

  if ((finishRequested && progress >= finishTarget) || (!finishRequested && elapsed >= 2000)) {
    self.postMessage({ type: "complete" });
    frame = 0;
    return;
  }
  frame = self.requestAnimationFrame(render);
}

self.onmessage = (event: MessageEvent<{ type: "start" | "stop" | "finish"; canvas?: OffscreenCanvas }>) => {
  if (event.data.type === "stop") {
    self.cancelAnimationFrame(frame);
    frame = 0;
    context = null;
    path = null;
    startedAt = 0;
    lastProgress = 0;
    finishRequested = false;
    finishTarget = 1;
    return;
  }

  if (event.data.type === "finish") {
    finishRequested = true;
    finishTarget = lastProgress < 0.5 ? 0.5 : 1;
    return;
  }

  if (!event.data.canvas) return;
  const canvas = event.data.canvas;
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  context = canvas.getContext("2d");
  path = new Path2D(PATH);
  startedAt = 0;
  lastProgress = 0;
  finishRequested = false;
  finishTarget = 1;
  frame = self.requestAnimationFrame(render);
};
