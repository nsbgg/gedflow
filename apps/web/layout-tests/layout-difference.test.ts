import { describe, expect, test } from "bun:test";
import { layoutPositionsDiffer } from "../src/layout/layout-difference";
import type { LayoutTreeDto } from "../src/layout/layout-protocol";

const layout = (nodes: LayoutTreeDto["nodes"]) => ({ nodes, links: [], dim: { width: 1, height: 1, x_off: 0, y_off: 0 }, main_id: "a", is_horizontal: false } satisfies LayoutTreeDto);
const node = (personId: string, x: number, y: number) => ({ personId, x, y, depth: 0 });

describe("layout position comparison", () => {
  test("ignores subpixel and exactly one-pixel movement", () => {
    expect(layoutPositionsDiffer(layout([node("a", 0, 0)]), layout([node("a", 1, 0)]))).toBe(false);
    expect(layoutPositionsDiffer(layout([node("a", 0, 0)]), layout([node("a", 0.4, -0.7)]))).toBe(false);
  });
  test("detects movement greater than one pixel and changed people", () => {
    expect(layoutPositionsDiffer(layout([node("a", 0, 0)]), layout([node("a", 1.01, 0)]))).toBe(true);
    expect(layoutPositionsDiffer(layout([node("a", 0, 0)]), layout([node("b", 0, 0)]))).toBe(true);
  });
});
