import { defineConfig } from "tsdown";
import { cpSync } from 'node:fs';
import { join } from 'node:path';

export default defineConfig({
  entry: "./src/index.ts",
  format: "esm",
  outDir: "./dist",
  clean: true,
  noExternal: [/@gedflow\/.*/],
  // Keep the SQLite client in its package so native bindings resolve correctly.
  external: ['@libsql/client'],
  onSuccess(config) {
    cpSync(new URL('../../packages/db/src/migrations/', import.meta.url), join(config.outDir, 'migrations'), { recursive: true });
  },
});
