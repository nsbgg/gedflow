import { compactHistoryArchive, expandHistoryArchive, type CompactHistoryArchive, type HistorySnapshot } from '@gedflow/api/domain/history-archive';
import type { Data } from '../types/data';
import type { GuestHistoryRecord } from './guest-tree';

type SnapshotDocument = {
  data: Data;
  relationshipTypes?: GuestHistoryRecord['beforeRelationshipTypes'];
  research?: GuestHistoryRecord['beforeResearch'];
};

function snapshot(data: Data, relationshipTypes: SnapshotDocument['relationshipTypes'], research: SnapshotDocument['research']): HistorySnapshot {
  return { title: 'Guest history', document: { data,
    ...(relationshipTypes === undefined ? {} : { relationshipTypes }),
    ...(research === undefined ? {} : { research }),
  } };
}

/** Keep repeated guest snapshots/media shared in browser storage, as in exports. */
export function compactGuestHistory(entries: GuestHistoryRecord[]): CompactHistoryArchive[] {
  const chunks: CompactHistoryArchive[] = [];
  const append = (batch: GuestHistoryRecord[]) => {
    try {
      chunks.push(compactHistoryArchive({ version: 1, entries: batch.map(entry => ({
        revision: entry.revision, operation: entry.operation, createdAt: entry.createdAt,
        actorName: 'Guest', source: 'web', targetRevision: null,
        before: snapshot(entry.before, entry.beforeRelationshipTypes, entry.beforeResearch),
        after: snapshot(entry.after, entry.afterRelationshipTypes, entry.afterResearch),
      })) }));
    } catch (error) {
      // Local history can outgrow a portable archive's aggregate decode budget.
      // Smaller chunks keep those safeguards without discarding local revisions.
      if (batch.length <= 1) throw error;
      const middle = Math.floor(batch.length / 2);
      append(batch.slice(0, middle));
      append(batch.slice(middle));
    }
  };
  for (let offset = 0; offset < entries.length; offset += 100) {
    append(entries.slice(offset, offset + 100));
  }
  return chunks;
}

function document(state: HistorySnapshot | null): SnapshotDocument {
  const value = state?.document;
  if (!value || typeof value !== 'object' || !('data' in value) || !Array.isArray(value.data)) {
    throw new Error('Stored guest history contains an invalid snapshot.');
  }
  return value as SnapshotDocument;
}

export function expandGuestHistory(archive: unknown): GuestHistoryRecord[] {
  if (Array.isArray(archive)) return archive.flatMap(expandGuestHistory);
  return expandHistoryArchive(archive).entries.map(entry => {
    const before = document(entry.before), after = document(entry.after);
    return {
      revision: entry.revision, operation: entry.operation, createdAt: new Date(entry.createdAt).toISOString(),
      before: before.data, after: after.data,
      ...(before.relationshipTypes === undefined ? {} : { beforeRelationshipTypes: before.relationshipTypes }),
      ...(after.relationshipTypes === undefined ? {} : { afterRelationshipTypes: after.relationshipTypes }),
      ...(before.research === undefined ? {} : { beforeResearch: before.research }),
      ...(after.research === undefined ? {} : { afterResearch: after.research }),
    };
  });
}
