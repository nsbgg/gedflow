import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Integration files configure DATABASE_URL before importing shared modules.
// Run each in a fresh process so module caches and closed clients cannot leak.
const tests = fileURLToPath(new URL('../tests/', import.meta.url));
let failed = false;
for (const file of readdirSync(tests).filter(name => name.endsWith('.test.ts')).sort()) {
  const result = Bun.spawnSync([process.execPath, 'test', `${tests}/${file}`, '--timeout', '30000'], {
    stdout: 'inherit', stderr: 'inherit',
  });
  if (result.exitCode !== 0) failed = true;
}
process.exitCode = failed ? 1 : 0;
