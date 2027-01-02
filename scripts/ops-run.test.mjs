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

function startSweep(policyOverridesJson) {
  const project = "moriacrew-pinned-dev";
  return spawnSync(
    process.execPath,
    ["scripts/ops-run.mjs", "scripts/report-sweep.ts", "--", "--project", project, "--bucket", `${project}.firebasestorage.app`],
    {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      env: { POLICY_OVERRIDES_JSON: policyOverridesJson },
      encoding: "utf8",
    },
  );
}

it("starts the disabled report sweep offline without credentials (PIN-311)", () => {
  const zero = startSweep(JSON.stringify({ report: { sweepBatch: 0 } }));
  expect(zero.status).toBe(0);
  expect(zero.stderr).toBe("");
  expect(JSON.parse(zero.stdout)).toEqual({
    code: 0, event: "report.sweep.dry_run", environment: "dev", disabled: true, due: 0,
  });
});

it.each(["private malformed JSON", JSON.stringify({ report: { sweepBatch: -1 } })])(
  "rejects invalid sweep Policy without echoing inputs, case $#",
  (policy) => {
    const failure = startSweep(policy);
    expect(failure.status).toBe(2);
    expect(failure.stdout).toBe("");
    expect(JSON.parse(failure.stderr)).toEqual({ code: 2, event: "report.sweep.invalid_config" });
  },
);
