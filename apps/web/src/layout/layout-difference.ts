import type { LayoutTreeDto } from "./layout-protocol";

export function layoutPositionsDiffer(previous: LayoutTreeDto, next: LayoutTreeDto, tolerancePx = 1): boolean {
  if (!Number.isFinite(tolerancePx) || tolerancePx < 0) throw new Error("Tolerance must be a non-negative finite number");
  const oldNodes = new Map(previous.nodes.map((node) => [node.personId, node]));
  if (oldNodes.size !== next.nodes.length) return true;
  return next.nodes.some((node) => {
    const old = oldNodes.get(node.personId);
    return !old || Math.abs(old.x - node.x) > tolerancePx || Math.abs(old.y - node.y) > tolerancePx;
  });
}
