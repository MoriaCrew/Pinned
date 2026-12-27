import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("bundles and loads the report operator before validating arguments (PIN-306)", () => {
  // With no command or project the real CLI stops before constructing any clients.
  // A missing bundler also exits 2, so require the CLI's own diagnostic.
  const result = spawnSync(process.execPath, ["scripts/ops-run.mjs", "scripts/report-ops.ts", "--"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: {},
    encoding: "utf8",
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(2);
  expect(result.stderr).toContain("A command is required.");
  expect(result.stderr).toContain("usage: npm run report:ops");
});
