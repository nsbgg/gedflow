export function getChartLifecycleKey(isLoading: boolean, resetVersion: number): string {
  return isLoading ? "loading" : `ready:${resetVersion}`;
}
