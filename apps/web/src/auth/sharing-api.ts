const serverUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) || 'http://localhost:3000';
export type SharingRole = 'viewer' | 'editor';
export type SharingAccess = {
  members: { userId: string; name: string; email: string; role: SharingRole | 'owner' }[];
  invitations: { id: string; role: SharingRole; maxUsers: number; approvedUsers: number; expiresAt: string }[];
  requests: { id: string; invitationId: string; userId: string; name: string; email: string; status: string; createdAt: string }[];
};
export type InvitationStatus = {
  requestId?: string;
  status: 'pending' | 'approved' | 'rejected' | 'revoked';
  treeId?: string;
  role?: SharingRole | 'owner';
};
export async function callSharing<T>(procedure: string, input: unknown, query = false): Promise<T> {
  const response = await fetch(`${serverUrl}/trpc/sharing.${procedure}${query ? '?input=' + encodeURIComponent(JSON.stringify(input)) : ''}`, {
    credentials: 'include', method: query ? 'GET' : 'POST',
    ...(!query ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) } : {}),
  });
  const payload = await response.json();
  if (!response.ok || payload.error) {
    const error = payload.error?.json ?? payload.error;
    const code = error?.data?.code;
    const message = error?.message;
    if (['CONFLICT', 'FORBIDDEN', 'NOT_FOUND', 'TOO_MANY_REQUESTS'].includes(code) && typeof message === 'string' && message.length <= 300) throw new Error(message);
    throw new Error('Sharing could not be updated. Check your access, invitation and verified email address.');
  }
  return payload.result.data.json ?? payload.result.data;
}
