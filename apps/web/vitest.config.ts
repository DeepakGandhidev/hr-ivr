import { defineConfig } from "vitest/config";
import path from "path";
import os from "os";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  // tsconfig keeps JSX as-is for Next; tests that render components need it
  // compiled.
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    globals: true,
    // Intake now keeps candidate files on disk; tests write to a temp folder,
    // never the server's asset directory.
    env: { TENANT_ASSET_DIR: path.join(os.tmpdir(), "pratibha-test-assets") },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
