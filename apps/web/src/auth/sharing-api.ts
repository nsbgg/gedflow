const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || 'http://localhost:3000';
export async function callSharing<T>(procedure: string, input: unknown, query = false): Promise<T> {
  const response = await fetch(`${serverUrl}/trpc/sharing.${procedure}${query ? '?input=' + encodeURIComponent(JSON.stringify(input)) : ''}`, {
    credentials: 'include', method: query ? 'GET' : 'POST',
    ...(!query ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) } : {}),
  });
  const payload = await response.json();
  if (!response.ok || payload.error) throw new Error('Sharing could not be updated. Check your access, invitation and verified email address.');
  return payload.result.data.json ?? payload.result.data;
}
