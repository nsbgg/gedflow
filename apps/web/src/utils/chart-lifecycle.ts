export function getChartLifecycleKey(personCount: number): "empty" | "populated" {
  return personCount === 0 ? "empty" : "populated";
}
