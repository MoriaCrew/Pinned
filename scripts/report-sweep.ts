/** PIN-311. Run through scripts/ops-run.mjs. No Storage or decision client. */
import { Firestore } from "@google-cloud/firestore";
import { FirestoreReportStore } from "../src/server/firestore-report-store";
import { runReportSweep } from "../src/server/report-sweep";

const result = await runReportSweep(process.argv.slice(2), async (projectId, before, batch) => {
  const db = new Firestore({ projectId });
  try {
    return await new FirestoreReportStore(db).countOpenDue(before, batch);
  } finally {
    await db.terminate();
  }
});

const log = result.code === 0 ? console.log : console.error;
log(JSON.stringify(result));
process.exitCode = result.code;
