export type ContributionSummary = {
  contributors: Array<{ userId: string | null; name: string; peopleAdded: number; revisions: number }>;
  recordedRevisions: number;
  excludedImportedRevisions: number;
};

const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || 'http://localhost:3000';

export async function getTreeContributions(treeId: string, signal?: AbortSignal): Promise<ContributionSummary> {
  const response = await fetch(`${serverUrl}/trpc/statistics.contributions?input=${encodeURIComponent(JSON.stringify({ treeId }))}`, {
    credentials: 'include', signal,
  });
  const payload = await response.json();
  if (!response.ok || payload.error) throw new Error(payload.error?.json?.message || payload.error?.message || 'Contributions could not be loaded.');
  const result = payload.result?.data?.json ?? payload.result?.data;
  if (!result || !Array.isArray(result.contributors)) throw new Error('The server returned invalid contribution statistics.');
  return result;
}
