import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const containers = process.env.TEST_CONTAINERS === "1";
const setupEnv = fileURLToPath(new URL("./test/setup-env.ts", import.meta.url));
const setupMocks = fileURLToPath(new URL("./test/setup-mocks.ts", import.meta.url));

export default defineConfig({
  resolve: {
    // TypeScript NodeNext imports use `.js` → map to `.ts` sources under Vitest/Vite
    extensionAlias: {
      ".js": [".ts", ".js"],
    },
  },
  test: {
    environment: "node",
    include: containers
      ? ["test/containers/**/*.test.ts"]
      : ["test/api/**/*.test.ts", "test/unit/**/*.test.ts"],
    // Hand-rolled unit scripts under src/*.test.ts run via `npm run test:unit` (tsx), not Vitest.
    setupFiles: containers ? [] : [setupEnv, setupMocks],
    fileParallelism: false,
    pool: "forks",
    testTimeout: containers ? 120_000 : 30_000,
    hookTimeout: containers ? 120_000 : 30_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/**/*.d.ts"],
      reporter: ["text", "json-summary"],
      reportsDirectory: "./coverage",
    },
  },
});
