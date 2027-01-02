import "server-only";
import { parseArgs } from "node:util";
import { getConfig } from "../config";
import { getPolicy } from "../policy/server";

/**
 * PIN-311. A dry run has only a count capability. The existing report operator
 * remains the sole writer until the separate scheduling handoff.
 */
type CountDue = (project: string, before: number, batch: number) => Promise<number>;

function readTarget(args: string[]) {
  // Keep repeated flags visible so a second target cannot silently win.
  const { values } = parseArgs({
    args,
    options: {
      project: { type: "string", multiple: true },
      bucket: { type: "string", multiple: true },
      mode: { type: "string", multiple: true },
    },
  });
  if (values.project?.length !== 1 || values.bucket?.length !== 1) return null;
  if (values.mode && (values.mode.length !== 1 || values.mode[0] !== "dry-run")) return null;

  const project = values.project[0];
  const bucket = values.bucket[0];
  if (project !== "moriacrew-pinned-dev" && project !== "moriacrew-pinned-prod") return null;
  if (bucket !== `${project}.firebasestorage.app`) return null;

  // An ambient target may veto an explicit target, never supply it.
  const config = getConfig();
  if (config.firebaseProjectId && config.firebaseProjectId !== project) return null;
  if (config.storageBucket && config.storageBucket !== bucket) return null;
  if (config.firestoreEmulatorHost) return null;
  return { project, batch: getPolicy().report.sweepBatch };
}

export async function runReportSweep(args: string[], countDue: CountDue) {
  let target;
  try {
    target = readTarget(args);
  } catch {
    // Argument and Policy errors can include the rejected input.
    target = null;
  }
  if (!target) return { code: 2, event: "report.sweep.invalid_config" } as const;

  const { project, batch } = target;
  try {
    const due = batch === 0 ? 0 : await countDue(project, Date.now(), batch);
    return {
      code: 0,
      event: "report.sweep.dry_run",
      environment: project === "moriacrew-pinned-dev" ? "dev" : "prod",
      disabled: batch === 0,
      due,
    } as const;
  } catch {
    // Neither SDK errors nor their stacks belong in job logs.
    return { code: 1, event: "report.sweep.failed" } as const;
  }
}
