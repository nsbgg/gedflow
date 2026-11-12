import { describe, expect, test } from "bun:test";
import { getChartLifecycleKey } from "../src/utils/chart-lifecycle";

describe("family chart lifecycle", () => {
  test("keeps the chart mounted from an empty loaded tree through import", () => {
    const emptyLoadedTree = getChartLifecycleKey(false, 1);
    const importedTree = getChartLifecycleKey(false, 1);

    expect(emptyLoadedTree).toBe("ready:1");
    expect(importedTree).toBe(emptyLoadedTree);
    expect(getChartLifecycleKey(true, 1)).toBe("loading");
  });
});
