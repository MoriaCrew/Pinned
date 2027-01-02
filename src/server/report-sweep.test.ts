import { describe, expect, it, vi } from "vitest";
import { getConfig, parseConfig } from "../config";
import { resolvePolicy } from "../policy/policy";
import * as policy from "../policy/server";
import { runReportSweep } from "./report-sweep";

vi.mock("../config", async (importOriginal) => {
  const { parseConfig } = await importOriginal<typeof import("../config")>();
  return { parseConfig, getConfig: vi.fn(() => parseConfig({})) };
});

const project = "moriacrew-pinned-dev";
const bucket = `${project}.firebasestorage.app`;
const target = ["--project", project, "--bucket", bucket];

describe("report sweep dry run (PIN-311)", () => {
  it("uses the same default batch as report:ops and returns only the dry-run summary", async () => {
    const count = vi.fn().mockResolvedValue(3);
    const start = Date.now();
    expect(await runReportSweep(target, count)).toEqual({
      code: 0, event: "report.sweep.dry_run", environment: "dev", disabled: false, due: 3,
    });
    expect(count).toHaveBeenCalledExactlyOnceWith(project, expect.any(Number), resolvePolicy(null).report.sweepBatch);
    expect(count.mock.calls[0][1]).toBeGreaterThanOrEqual(start);
    expect(count.mock.calls[0][1]).toBeLessThanOrEqual(Date.now());
  });

  it("honors an override and skips the client entirely when the batch is disabled", async () => {
    const count = vi.fn().mockResolvedValue(0);
    const getPolicy = vi.spyOn(policy, "getPolicy")
      .mockReturnValueOnce(resolvePolicy({ report: { sweepBatch: 7 } }))
      .mockReturnValueOnce(resolvePolicy({ report: { sweepBatch: 0 } }));
    try {
      expect(await runReportSweep(target, count)).toMatchObject({ disabled: false, due: 0 });
      expect(await runReportSweep(target, count)).toMatchObject({ disabled: true, due: 0 });
      expect(count).toHaveBeenCalledExactlyOnceWith(project, expect.any(Number), 7);
    } finally {
      getPolicy.mockRestore();
    }
  });

  it.each([
    [],
    ["--project", project],
    ["--bucket", bucket],
    ["--project", "other", "--bucket", "other.firebasestorage.app"],
    ["--project", project, "--bucket", "moriacrew-pinned-prod.firebasestorage.app"],
    [...target, "--project", project],
    [...target, "--bucket", bucket],
    [...target, "--mode", "dry-run", "--mode", "dry-run"],
    [...target, "--mode", "apply"],
    [...target, "--batch", "1"],
    [...target, "release-holds"],
    [...target, "--mode"],
  ].map((args) => ({ args })))("refuses invalid arguments before any query, case $#", async ({ args }) => {
    const count = vi.fn();
    expect(await runReportSweep(args, count)).toEqual({ code: 2, event: "report.sweep.invalid_config" });
    expect(count).not.toHaveBeenCalled();
  });

  it("fails closed without echoing SDK exceptions or reporting an empty success", async () => {
    const count = vi.fn().mockRejectedValue(new Error("private failure detail"));
    expect(await runReportSweep([...target, "--mode", "dry-run"], count)).toEqual({
      code: 1, event: "report.sweep.failed",
    });
  });

  it.each([
    { GOOGLE_CLOUD_PROJECT: "other-project" },
    { STORAGE_BUCKET: "other-bucket" },
    { FIRESTORE_EMULATOR_HOST: "localhost" },
  ])("refuses conflicting ambient targets, case $#", async (env) => {
    vi.mocked(getConfig).mockReturnValueOnce(parseConfig(env));
    const count = vi.fn();
    expect(await runReportSweep(target, count)).toEqual({ code: 2, event: "report.sweep.invalid_config" });
    expect(count).not.toHaveBeenCalled();
  });
});
