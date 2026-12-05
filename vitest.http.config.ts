import { defineConfig } from "vitest/config";

// HTTP regression tests against the built Worker. Run `npm run build` first.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/http/**/*.test.ts"],
    testTimeout: 15_000,
  },
});
