import { expect, test } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('real Node WebSocket upgrades enforce origin, peer quotas and release stalled clients', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'gedflow-layout-security-'));
  const output = join(directory, 'probe.mjs');
  const build = await Bun.build({ entrypoints: [new URL('./fixtures/layout-security-probe.ts', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')], target: 'node', format: 'esm' });
  expect(build.success).toBe(true);
  await Bun.write(output, build.outputs[0]!);
  const child = Bun.spawn(['node', output], { env: { ...process.env, CORS_ORIGIN: 'http://localhost:3001', GEDFLOW_WEB_ORIGIN: 'http://localhost:3001' }, stdout: 'pipe', stderr: 'pipe' });
  const timeout = setTimeout(() => child.kill(), 8000);
  try {
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
    expect(stdout).toContain('idle recovery and upload deadline passed');
  } finally { clearTimeout(timeout); child.kill(); }
}, 15000);
