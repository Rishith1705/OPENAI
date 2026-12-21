import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: { JWT_SECRET: "test-secret-test-secret-test-secret-1234", NODE_ENV: "test" },
    hookTimeout: 30_000,
    testTimeout: 15_000,
  },
});
