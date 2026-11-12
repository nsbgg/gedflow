import { describe, expect, test } from "bun:test";
import { getChartLifecycleKey } from "../src/utils/chart-lifecycle";

describe("family chart lifecycle", () => {
  test("keeps a mounted chart when importing a tree with a different number of people", () => {
    expect(getChartLifecycleKey(11)).toBe(getChartLifecycleKey(401));
    expect(getChartLifecycleKey(0)).not.toBe(getChartLifecycleKey(401));
  });
});
