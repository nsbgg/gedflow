import { defineConfig } from "tsdown";

export default defineConfig({
  entry: "./src/index.ts",
  format: "esm",
  outDir: "./dist",
  clean: true,
  noExternal: [/@gedflow\/.*/],
  // Keep the SQLite client in its package so native bindings resolve correctly.
  external: ['@libsql/client'],
});
