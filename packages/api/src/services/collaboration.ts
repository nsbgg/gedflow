import { TRPCError } from '@trpc/server';
import type { CanonicalDocument } from './tree-document';

export type Presence = { personId: string; userId: string; name: string; image: string | null };
type Connection = { treeId: string; userId: string; name: string; image: string | null; personId: string | null; expires: number; selectionExpires: number };
const connections = new Map<string, Connection>();
const writes = new Map<string, Map<string, number>>();
/** Keep selections and asynchronous DB commits ordered in this API process. */
export async function collaborativeWrite<T>(treeId: string, userId: string, work: () => Promise<T>): Promise<T> {
  const active = writes.get(treeId) || new Map<string, number>();
  writes.set(treeId, active); active.set(userId, (active.get(userId) || 0) + 1);
  try { return await work(); } finally {
    const remaining = (active.get(userId) || 1) - 1;
    if (remaining) active.set(userId, remaining); else active.delete(userId);
    if (!active.size) writes.delete(treeId);
  }
}
const listeners = new Map<() => void, string>();
export const onCollaborationActivity = (treeId: string, listener: () => void) => { listeners.set(listener, treeId); return () => { listeners.delete(listener); }; };
export function signalCollaborationActivity(treeId?: string) {
  for (const [listener, subscribedTree] of listeners) if (treeId === undefined || treeId === subscribedTree) {
    try { listener(); } catch { /* A disconnected stream must not fail a committed write. */ }
  }
}
function prune() { for (const [id, connection] of connections) { if (connection.expires < Date.now()) connections.delete(id); else if (connection.selectionExpires < Date.now()) connection.personId = null; } }
export function connectCollaborator(id: string, connection: Omit<Connection, 'personId' | 'expires' | 'selectionExpires'>) {
  prune();
  if (connections.has(id) || connections.size >= 500 || [...connections.values()].filter(item => item.userId === connection.userId).length >= 8) throw new Error('Collaboration connection unavailable');
  connections.set(id, { ...connection, personId: null, expires: Date.now() + 30_000, selectionExpires: 0 });
}
export function disconnectCollaborator(id: string) { const treeId = connections.get(id)?.treeId; connections.delete(id); if (treeId) signalCollaborationActivity(treeId); }
export function renewCollaborator(id: string) { const connection = connections.get(id); if (connection) connection.expires = Date.now() + 30_000; }
export function collaborationPresence(treeId: string): Presence[] {
  prune();
  return [...connections.values()].filter(connection => connection.treeId === treeId && connection.personId)
    .map(connection => ({ personId: connection.personId!, userId: connection.userId, name: connection.name, image: connection.image }));
}
export function selectCollaborativePerson(id: string, treeId: string, userId: string, personId: string | null) {
  prune();
  const connection = connections.get(id);
  if (!connection || connection.treeId !== treeId || connection.userId !== userId) throw new TRPCError({ code: 'FORBIDDEN', message: 'Reconnect before editing.' });
  if (personId && connection.personId !== personId && [...(writes.get(treeId)?.keys() || [])].some(id => id !== userId)) throw new TRPCError({ code: 'CONFLICT', message: 'The tree is being synchronized. Please try again shortly.' });
  if (personId && collaborationPresence(treeId).some(item => item.personId === personId && item.userId !== userId)) {
    throw new TRPCError({ code: 'CONFLICT', message: 'This person is being edited by another collaborator.' });
  }
  connection.personId = personId;
  connection.selectionExpires = Date.now() + 30_000;
  connection.expires = Date.now() + 30_000;
  signalCollaborationActivity(treeId);
  return { selected: personId };
}
export function assertUnlockedChanges(treeId: string, userId: string, before: CanonicalDocument, after: CanonicalDocument) {
  const locked = new Set(collaborationPresence(treeId).filter(item => item.userId !== userId).map(item => item.personId));
  if (!locked.size) return;
  const oldPeople = new Map(before.people.map(person => [person.id, person]));
  const newPeople = new Map(after.people.map(person => [person.id, person]));
  for (const id of locked) if (JSON.stringify(oldPeople.get(id)) !== JSON.stringify(newPeople.get(id))) {
    throw new TRPCError({ code: 'CONFLICT', message: 'This person is being edited by another collaborator.' });
  }
  for (const id of locked) if (JSON.stringify(before.images.filter(image => image.personId === id)) !== JSON.stringify(after.images.filter(image => image.personId === id))) {
    throw new TRPCError({ code: 'CONFLICT', message: 'This person is being edited by another collaborator.' });
  }
  const oldRelations = new Map(before.relationships.map(item => [item.id, item]));
  const newRelations = new Map(after.relationships.map(item => [item.id, item]));
  for (const id of new Set([...oldRelations.keys(), ...newRelations.keys()])) {
    const previous = oldRelations.get(id), next = newRelations.get(id);
    if (JSON.stringify(previous) === JSON.stringify(next)) continue;
    if ([...(previous?.personIds || []), ...(previous?.childIds || []), ...(next?.personIds || []), ...(next?.childIds || [])].some(id => locked.has(id))) {
      throw new TRPCError({ code: 'CONFLICT', message: 'A person in this relationship is being edited by another collaborator.' });
    }
  }
}
