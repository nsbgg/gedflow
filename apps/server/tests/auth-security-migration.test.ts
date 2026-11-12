import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'node:fs';

test('security migration preserves verified accounts and pending enrollments', () => {
  const db = new Database(':memory:');
  try {
    for (const file of ['0000_jazzy_the_twelve.sql', '0005_username_auth.sql', '0006_peaceful_betty_brant.sql']) {
      db.exec(readFileSync(new URL(`../../../packages/db/src/migrations/${file}`, import.meta.url), 'utf8'));
    }
    for (const [id, enabled] of [['active', 1], ['pending', 0]] as const) {
      db.run('INSERT INTO user (id, name, email, updated_at, two_factor_enabled) VALUES (?, ?, ?, ?, ?)', [id, id, `${id}@example.test`, Date.now(), enabled]);
      db.run('INSERT INTO two_factor (id, user_id, secret, backup_codes) VALUES (?, ?, ?, ?)', [id, id, 'synthetic-encrypted-secret', 'synthetic-encrypted-codes']);
    }
    db.exec(readFileSync(new URL('../../../packages/db/src/migrations/0008_broken_the_hand.sql', import.meta.url), 'utf8'));
    expect(db.query('SELECT user_id, verified, failed_verification_count, locked_until, secret, backup_codes FROM two_factor ORDER BY user_id').all()).toEqual([
      { user_id: 'active', verified: 1, failed_verification_count: 0, locked_until: null, secret: 'synthetic-encrypted-secret', backup_codes: 'synthetic-encrypted-codes' },
      { user_id: 'pending', verified: 0, failed_verification_count: 0, locked_until: null, secret: 'synthetic-encrypted-secret', backup_codes: 'synthetic-encrypted-codes' },
    ]);
  } finally { db.close(); }
});
