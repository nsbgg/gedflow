import { auth } from '@gedflow/auth';
import { db } from '@gedflow/db';
import { user, session, account, passkey, rateLimit } from '@gedflow/db/schema/auth';
import { genealogyTree, importSession, layoutSnapshot, treeMember, treeInvitation } from '@gedflow/db/schema/genealogy';
import { treeHistory } from '@gedflow/db/schema/tree-history';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { exportTreeHistory } from './tree-history';
import { listMcpTokens } from './mcp-tokens';

export async function confirmAccountPassword(userId: string, password: string, headers: Headers) {
  const key = `account-data:${userId}`;
  const now = Date.now();
  const [attempt] = await db.insert(rateLimit).values({ id: crypto.randomUUID(), key, count: 1, lastRequest: now })
    .onConflictDoUpdate({ target: rateLimit.key, set: {
      count: sql`CASE WHEN ${rateLimit.lastRequest} < ${now - 60_000} THEN 1 ELSE ${rateLimit.count} + 1 END`,
      lastRequest: sql`CASE WHEN ${rateLimit.lastRequest} < ${now - 60_000} THEN ${now} ELSE ${rateLimit.lastRequest} END`,
    } }).returning({ count: rateLimit.count });
  if (!attempt || attempt.count > 5) throw new TRPCError({ code: 'TOO_MANY_REQUESTS', message: 'Too many attempts. Wait a minute and try again.' });
  try {
    const current = await auth.api.getSession({ headers });
    if (!current || current.user.id !== userId) throw new Error();
    const result = await auth.api.verifyPassword({ body: { password }, headers });
    if (!result.status) throw new Error();
  } catch { throw new TRPCError({ code: 'FORBIDDEN', message: 'Confirm your current password, or sign in again.' }); }
}

export async function exportAccountData(userId: string) {
  const [profile] = await db.select({ id: user.id, name: user.name, email: user.email, username: user.username,
    image: user.image, emailVerified: user.emailVerified, twoFactorEnabled: user.twoFactorEnabled,
    createdAt: user.createdAt, updatedAt: user.updatedAt }).from(user).where(eq(user.id, userId));
  if (!profile) throw new TRPCError({ code: 'NOT_FOUND', message: 'Account not found.' });
  const trees = await db.select().from(genealogyTree).where(eq(genealogyTree.ownerUserId, userId));
  const exportedTrees = [];
  for (const tree of trees) exportedTrees.push({ id: tree.id, title: tree.title, revision: tree.revision,
    sourceFormat: tree.sourceFormat, createdAt: tree.createdAt, updatedAt: tree.updatedAt,
    document: tree.data, history: await exportTreeHistory(userId, { treeId: tree.id }) });
  return { format: 'gedflow-account' as const, version: 1, exportedAt: new Date().toISOString(), profile,
    trees: exportedTrees,
    memberships: await db.select({ treeId: treeMember.treeId, role: treeMember.role }).from(treeMember).where(eq(treeMember.userId, userId)),
    invitations: await db.select({ treeId: treeInvitation.treeId, email: treeInvitation.email, role: treeInvitation.role, expiresAt: treeInvitation.expiresAt })
      .from(treeInvitation).where(eq(treeInvitation.createdBy, userId)),
    connections: await listMcpTokens(userId),
    passkeys: await db.select({ name: passkey.name, createdAt: passkey.createdAt }).from(passkey).where(eq(passkey.userId, userId)),
    sessions: await db.select({ createdAt: session.createdAt, expiresAt: session.expiresAt,
      ipAddress: session.ipAddress, userAgent: session.userAgent }).from(session).where(eq(session.userId, userId)),
    signInMethods: await db.select({ provider: account.providerId, createdAt: account.createdAt }).from(account).where(eq(account.userId, userId)),
    imports: await db.select({ fileName: importSession.fileName, sourceFormat: importSession.sourceFormat,
      status: importSession.status, createdAt: importSession.createdAt }).from(importSession).where(eq(importSession.userId, userId)),
    layouts: trees.length ? await db.select({ treeKey: layoutSnapshot.treeKey, layout: layoutSnapshot.layout }).from(layoutSnapshot)
      .where(and(eq(layoutSnapshot.userId, userId), inArray(layoutSnapshot.treeKey, trees.map(tree => `account:${tree.id}`)))) : [],
  };
}

export async function deleteAccountData(userId: string) {
  return db.transaction(async tx => {
    const [foreignKeys] = await tx.all<{ foreign_keys: number }>(sql`PRAGMA foreign_keys`);
    if (foreignKeys?.foreign_keys !== 1) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Account deletion is temporarily unavailable.' });
    // Date rows have no tree owner FK. Capture referenced dates and old normalized
    // date IDs before cascading the trees; preserve dates still used elsewhere.
    const dates = await tx.all<{ id: string }>(sql`
      SELECT d.id FROM genealogy_date d WHERE
        EXISTS (SELECT 1 FROM genealogy_tree t WHERE t.owner_user_id = ${userId} AND substr(d.id,1,length(t.id)+1) = t.id || ':')
        OR d.id IN (
          SELECT e.date_id FROM genealogy_person_event e JOIN genealogy_person p ON p.id=e.person_id JOIN genealogy_tree t ON t.id=p.tree_id WHERE t.owner_user_id=${userId}
          UNION SELECT r.start_date_id FROM genealogy_relationship r JOIN genealogy_tree t ON t.id=r.tree_id WHERE t.owner_user_id=${userId}
          UNION SELECT r.end_date_id FROM genealogy_relationship r JOIN genealogy_tree t ON t.id=r.tree_id WHERE t.owner_user_id=${userId}
          UNION SELECT n.from_date_id FROM genealogy_person_name n JOIN genealogy_person p ON p.id=n.person_id JOIN genealogy_tree t ON t.id=p.tree_id WHERE t.owner_user_id=${userId}
          UNION SELECT n.to_date_id FROM genealogy_person_name n JOIN genealogy_person p ON p.id=n.person_id JOIN genealogy_tree t ON t.id=p.tree_id WHERE t.owner_user_id=${userId}
          UNION SELECT r.from_date_id FROM genealogy_person_residence r JOIN genealogy_person p ON p.id=r.person_id JOIN genealogy_tree t ON t.id=p.tree_id WHERE t.owner_user_id=${userId}
          UNION SELECT r.to_date_id FROM genealogy_person_residence r JOIN genealogy_person p ON p.id=r.person_id JOIN genealogy_tree t ON t.id=p.tree_id WHERE t.owner_user_id=${userId}
        )`);
    await tx.delete(importSession).where(eq(importSession.userId, userId));
    // Other owners' trees survive. Retained collaborative history loses the name.
    await tx.update(treeHistory).set({ actorName: 'Deleted account' }).where(eq(treeHistory.userId, userId));
    // Reset/second-factor tokens and pending passkey ceremonies have no user FK.
    await tx.run(sql`DELETE FROM verification WHERE value=${userId}
      OR CASE WHEN json_valid(value) THEN json_extract(value,'$.userId') END = ${userId}
      OR CASE WHEN json_valid(value) THEN json_extract(value,'$.userData.id') END = ${userId}`);
    await tx.delete(user).where(eq(user.id, userId));
    for (const date of dates) await tx.run(sql`DELETE FROM genealogy_date WHERE id=${date.id}
      AND NOT EXISTS (SELECT 1 FROM genealogy_person_event WHERE date_id=${date.id})
      AND NOT EXISTS (SELECT 1 FROM genealogy_relationship WHERE start_date_id=${date.id} OR end_date_id=${date.id})
      AND NOT EXISTS (SELECT 1 FROM genealogy_person_name WHERE from_date_id=${date.id} OR to_date_id=${date.id})
      AND NOT EXISTS (SELECT 1 FROM genealogy_person_residence WHERE from_date_id=${date.id} OR to_date_id=${date.id})`);
    await tx.delete(rateLimit).where(eq(rateLimit.key, `account-data:${userId}`));
    return { deleted: true };
  });
}
