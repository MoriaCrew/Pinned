#!/usr/bin/env node
/**
 * PIN-292 weekly upkeep collector (docs/21-upkeep.md). Read-only for the
 * repo, GitHub and the hosted sites; needs git, npm and a signed-in gh.
 *
 *   npm run upkeep:check                       measure and print the report
 *   npm run upkeep:check -- --save-state FILE  also write what the vendor pages say
 *                                              today, for next week's comparison
 *
 * Vendor pages are compared with the last saved state, the file
 * vendor-pages.txt on the branch `upkeep-state`. The file holds one short hash
 * per line of text, never the vendors' text itself (public repo).
 *
 * Every section is guarded: a check that could not run is listed under
 * COULD NOT CHECK and is never shown as clean.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const REPO = "MoriaCrew/Pinned";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const STATE_REF = "origin/upkeep-state";
const STATE_FILE = "vendor-pages.txt";
const ROLLOUT = { dev: "moriacrew-pinned-dev", main: "moriacrew-pinned-prod" };
const SITES = { dev: "https://dev.pinneds.com", prod: "https://pinneds.com" };
const PAGES = {
  "meta-models": "https://dev.meta.ai/docs/models.md",
  "meta-pricing": "https://dev.meta.ai/docs/pricing-rate-limits",
  "meta-muse-spark": "https://dev.meta.ai/docs/muse-spark",
  "meta-muse-image": "https://dev.meta.ai/docs/muse-image",
  "firebase-releases": "https://firebase.google.com/support/releases?hl=en",
  "firebase-admin-node": "https://firebase.google.com/support/release-notes/admin/node?hl=en",
  "app-hosting-frameworks": "https://firebase.google.com/docs/app-hosting/frameworks-tooling?hl=en",
  "cloud-run-runtimes": "https://docs.cloud.google.com/run/docs/runtime-support?hl=en",
};
const SHOWN_LINES = 60;

const saveAt = process.argv.indexOf("--save-state");
const savePath = saveAt > 0 ? process.argv[saveAt + 1] : null;
if (saveAt > 0 && !savePath) {
  console.error("--save-state needs a file name");
  process.exit(2);
}

process.noDeprecation = true; // the shell option below is on purpose, with fixed arguments
const pExec = promisify(execFile);
/** Runs a command; npm is a .cmd file on Windows, so it needs a shell there. */
async function run(cmd, args, { cwd = ROOT, shell = false, okCodes = [0] } = {}) {
  try {
    const { stdout } = await pExec(cmd, args, { cwd, shell, maxBuffer: 64 << 20, timeout: 90_000, windowsHide: true });
    return stdout;
  } catch (e) {
    if (okCodes.includes(e.code) && e.stdout) return e.stdout;
    throw new Error(`${cmd} ${args[0]}: ${String(e.stderr || e.message).trim().split("\n")[0].slice(0, 160)}`);
  }
}
const git = (...a) => run("git", a);
const gh = async (path, jq) => JSON.parse((await run("gh", ["api", path, ...(jq ? ["--jq", jq] : [])])) || "null");
async function get(url, headers = {}) {
  const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; docs-check)", "accept-language": "en-US,en;q=0.9", ...headers }, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
}

const failed = [];
/** Errors reach the report and Linear: a credential must never travel in one. */
const redact = (t) => String(t).replace(/ya29\.[\w.-]+/g, "<token>").replace(/Bearer\s+[^"]*/gi, "Bearer <redacted>").replace(/\b(gh[opsu]_|github_pat_|sk_|rk_|AIza)[\w-]+/g, "<key>").split("\n")[0].slice(0, 220);
async function section(name, fn) {
  try {
    return await fn();
  } catch (e) {
    failed.push(`${name}: ${redact(e.message)}`);
    return null;
  }
}

const parts = (v) => String(v).split(/[.-]/).slice(0, 3).map(Number);
const newer = (a, b) => {
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};
const jump = (from, to) => {
  const [f, t] = [parts(from), parts(to)];
  if (f[0] !== t[0] || (f[0] === 0 && f[1] !== t[1])) return "MAJOR";
  return f[1] !== t[1] ? "minor" : "patch";
};

function pageText(body, isHtml) {
  if (!isHtml) return body;
  return body
    .replace(/<(script|style|svg|head|nav|footer|devsite-[a-z-]*nav)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|li|h[1-6]|tr|div|section|pre|table)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"');
}
const toLines = (t) => [...new Set(t.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l.length > 3))];

await section("git fetch", () => git("fetch", "origin", "dev", "main", "--quiet"));
// No branch yet means no earlier run; a branch that cannot be read is a failure.
const saved = await section("Saved state (vendor pages cannot be compared)", async () => {
  if (!(await git("ls-remote", "--heads", "origin", "upkeep-state")).trim()) return null;
  await git("fetch", "origin", "+refs/heads/upkeep-state:refs/remotes/origin/upkeep-state", "--quiet");
  return git("show", `${STATE_REF}:${STATE_FILE}`);
});
const baseline = new Map();
for (const line of (saved || "").split("\n")) {
  const [key, hash] = line.split(" ");
  if (hash) baseline.set(key, (baseline.get(key) || new Set()).add(hash));
}
const hashOf = (line) => createHash("sha256").update(line).digest("hex").slice(0, 12);

const lockOf = (ref) => git("show", `${ref}:package-lock.json`);
const manifestOf = (ref) => git("show", `${ref}:package.json`);

async function audit(ref) {
  const dir = mkdtempSync(join(tmpdir(), "pinned-audit-"));
  try {
    writeFileSync(join(dir, "package.json"), await manifestOf(ref));
    writeFileSync(join(dir, "package-lock.json"), await lockOf(ref));
    // npm audit exits 1 when it finds something: that is a result, not an error.
    const j = JSON.parse(await run("npm", ["audit", "--package-lock-only", "--json"], { cwd: dir, shell: process.platform === "win32", okCodes: [0, 1] }));
    if (!j.metadata) throw new Error(j.message || j.error?.summary || "no audit metadata");
    const lock = JSON.parse(readFileSync(join(dir, "package-lock.json"), "utf8")).packages;
    return {
      totals: j.metadata.vulnerabilities,
      rows: Object.values(j.vulnerabilities).map((v) => ({
        name: v.name,
        severity: v.severity,
        direct: v.isDirect,
        // Every installed copy is a build or test tool: it never runs on the server.
        devOnly: v.nodes.every((n) => lock[n]?.dev),
        advisories: v.via.filter((x) => typeof x === "object").map((x) => x.url.split("/").pop()),
        fix: v.fixAvailable === true ? "in range" : v.fixAvailable ? `${v.fixAvailable.name}@${v.fixAvailable.version}${v.fixAvailable.isSemVerMajor ? " MAJOR" : ""}` : "none yet",
      })),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const [alerts, secrets, prs, ahead, auditDev, auditMain, outdated, models, spark, hosting, sites, pages] = await Promise.all([
  section("Dependabot alerts", async () => {
    try {
      return await gh(`repos/${REPO}/dependabot/alerts?state=open&per_page=100`, "[.[]|{n:.number,sev:.security_advisory.severity,pkg:.dependency.package.name,ghsa:.security_advisory.ghsa_id,fix:.security_vulnerability.first_patched_version.identifier}]");
    } catch (e) {
      if (/disabled/i.test(e.message)) throw new Error("alerts are switched OFF on the repository (npm audit below covers npm only)");
      throw e;
    }
  }),
  section("Secret scanning", () => gh(`repos/${REPO}/secret-scanning/alerts?state=open&per_page=100`, "[.[]|{n:.number,type:.secret_type_display_name}]")),
  // REST only: a proxied gh login may not reach GraphQL, which `gh pr list` needs.
  section("Open pull requests", async () => {
    const open = await gh(`repos/${REPO}/pulls?state=open&per_page=100`, "[.[]|{n:.number,by:.user.login,base:.base.ref,draft,title,sha:.head.sha}]");
    return Promise.all(open.map(async (p) => {
      const runs = await gh(`repos/${REPO}/commits/${p.sha}/check-runs?per_page=100`, "[.check_runs[]|{name,status,conclusion}]");
      return { ...p, checks: runs.map((c) => `${c.name}=${c.conclusion || c.status}`).join(", ") || "no checks" };
    }));
  }),
  section("dev ahead of main", async () => ({ files: (await git("diff", "--name-only", "origin/main", "origin/dev")).trim().split("\n").filter(Boolean), dev: (await git("rev-parse", "--short", "origin/dev")).trim(), main: (await git("rev-parse", "--short", "origin/main")).trim() })),
  section("npm audit (dev)", () => audit("origin/dev")),
  section("npm audit (main = prod)", () => audit("origin/main")),
  section("Direct dependencies", async () => {
    const m = JSON.parse(await manifestOf("origin/dev"));
    const lock = JSON.parse(await lockOf("origin/dev")).packages;
    return Promise.all(Object.entries({ ...m.dependencies, ...m.devDependencies }).map(async ([name, range]) => {
      const latest = (await (await get(`https://registry.npmjs.org/${name}/latest`)).json()).version;
      const locked = lock[`node_modules/${name}`]?.version;
      return { name, range, locked, latest, jump: locked && newer(latest, locked) ? jump(locked, latest) : null };
    }));
  }),
  section("Meta model IDs in use", async () => {
    const src = await git("show", "origin/dev:src/config.ts");
    const block = src.match(/DEFAULT_META_MODELS\s*=\s*\{([\s\S]*?)\}/);
    if (!block) throw new Error("DEFAULT_META_MODELS not found in src/config.ts");
    return [...block[1].matchAll(/(\w+):\s*"([^"]+)"/g)].map(([, role, id]) => ({ role, id }));
  }),
  section("Muse Spark Open (translations)", async () => {
    const used = (await git("show", "origin/dev:scripts/i18n-translate.mjs")).match(/I18N_MODEL \|\| "([^"]+)"/)?.[1];
    if (!used) throw new Error("I18N_MODEL default not found");
    const found = (await (await get("https://huggingface.co/api/models?author=meta-models&limit=100")).json()).map((x) => x.id).filter((x) => /spark/i.test(x));
    return { used, found };
  }),
  section("App Hosting rollouts", async () => {
    const node = JSON.parse(await manifestOf("origin/dev")).engines?.node?.match(/\d+/)?.[0];
    if (!node) throw new Error("engines.node not found in package.json");
    const rollouts = await Promise.all(Object.entries(ROLLOUT).map(async ([branch, project]) => {
      const sha = (await git("rev-parse", `origin/${branch}`)).trim();
      const name = encodeURIComponent(`App Hosting - Rollout (${project}/europe-west4/pinned-web)`);
      const runs = await gh(`repos/${REPO}/commits/${sha}/check-runs?check_name=${name}`, "[.check_runs[]|{status,conclusion,at:.completed_at}]");
      return { branch, project, sha: sha.slice(0, 7), run: runs[0] || null };
    }));
    return { node, rollouts };
  }),
  section("Site health", () => Promise.all(Object.entries(SITES).map(async ([env, u]) => {
    const j = await (await get(`${u}/api/health`)).json();
    return { env, ok: j.ok, aiMock: j.aiMock, authMode: j.authMode, plusMode: j.plusMode };
  }))),
  Promise.all(Object.entries(PAGES).map(([key, url]) => section(`Page ${key}`, async () => {
    const r = await get(url);
    const body = await r.text();
    // Google picks a language per request; a translated page would read as all-new.
    const lang = body.match(/<html[^>]*\blang="([a-zA-Z-]+)"/)?.[1];
    if (lang && !/^en/i.test(lang)) throw new Error(`served in "${lang}", not English: run again`);
    const text = pageText(body, /html/.test(r.headers.get("content-type") || ""));
    const now = toLines(text);
    // A real page has hundreds of lines; a consent wall or error page does not.
    if (now.length < 30) throw new Error(`only ${now.length} lines of text at ${url}: layout changed or blocked`);
    const old = baseline.get(key);
    const hashes = new Set(now.map(hashOf));
    return { key, url, text, hashes, added: old && now.filter((l) => !old.has(hashOf(l))), removed: old && [...old].filter((x) => !hashes.has(x)).length };
  }))),
]);

const page = (k) => pages.find((p) => p?.key === k);
const flags = [];
const out = [];
const h = (t) => out.push("", `## ${t}`);

// Models: compare the IDs in use with what Meta's own pages list.
h("Meta models");
const listed = [...new Set(["meta-models", "meta-pricing"].flatMap((k) => page(k)?.text.match(/\b(?:muse-[a-z]+(?:-[a-z]+)*|sam)-\d+\.\d+(?:-[a-z]+)?\b/g) || []))].sort();
if (!listed.length) failed.push("Model comparison: no model IDs could be read from Meta's pages");
else if (models) {
  const split = (id) => id.match(/^(.*?)-(\d+\.\d+)(-[a-z]+)?$/);
  for (const { role, id } of models) {
    const [, fam, ver] = split(id) || [];
    // *-contributor variants are never used for people's photos (src/config.ts).
    const up = listed.filter((x) => { const s = split(x); return s && s[1] === fam && !s[3] && newer(s[2], ver); });
    const gone = !listed.includes(id);
    if (gone) flags.push(`MODEL GONE: ${id} (${role}) is no longer listed by Meta`);
    if (up.length) flags.push(`NEWER MODEL: ${role} uses ${id}, Meta lists ${up.join(", ")}`);
    out.push(`- ${role}: ${id} ${gone ? "NOT LISTED" : up.length ? `-> ${up.join(", ")}` : "latest"}`);
  }
  out.push(`- all IDs on Meta's pages: ${listed.join(", ")}`);
}
if (spark) out.push(`- translations use ${spark.used}; published by meta-models: ${spark.found.join(", ") || "none found"}`);

h("Vulnerabilities");
for (const [name, a] of [["dev", auditDev], ["main (prod)", auditMain]]) {
  if (!a) continue;
  const t = a.totals;
  out.push(`- ${name}: ${t.total} (critical ${t.critical}, high ${t.high}, moderate ${t.moderate}, low ${t.low})`);
  if (t.critical + t.high) flags.push(`VULNERABILITIES on ${name}: ${t.critical} critical, ${t.high} high`);
}
const row = (r) => `  - ${r.severity} ${r.name}${r.direct ? " (direct)" : ""}${r.devOnly ? " [build/test tool only]" : ""}, fix: ${r.fix}${r.advisories.length ? `, ${r.advisories.join(" ")}` : ""}`;
if (auditDev) out.push("- on dev:", ...auditDev.rows.map(row));
if (auditDev && auditMain) {
  // Fixed on dev already: a promotion clears these from prod.
  const only = auditMain.rows.filter((r) => !auditDev.rows.some((d) => d.name === r.name));
  out.push("- on main only (a promotion clears them):", ...(only.length ? only.map(row) : ["  - none"]));
}
if (alerts) { out.push(`- Dependabot alerts open: ${alerts.length}`); for (const a of alerts) out.push(`  - #${a.n} ${a.sev} ${a.pkg} ${a.ghsa}, fixed in ${a.fix || "none yet"}`); }
if (secrets) { out.push(`- secret scanning alerts open: ${secrets.length}`); if (secrets.length) flags.push(`SECRET ALERTS open: ${secrets.map((s) => `#${s.n} ${s.type}`).join(", ")}`); }

h("Direct dependencies behind");
for (const d of outdated?.filter((x) => x.jump) || []) out.push(`- ${d.jump} ${d.name} ${d.locked} -> ${d.latest} (range ${d.range})`);
if (outdated && !outdated.some((x) => x.jump)) out.push("- none");

h("Pull requests and promotion");
for (const p of prs || []) out.push(`- #${p.n}${p.draft ? " draft" : ""} -> ${p.base} by ${p.by}: ${p.title} [${p.checks}]`);
if (prs && !prs.length) out.push("- no open pull requests");
if (ahead) out.push(`- dev ${ahead.dev} differs from main ${ahead.main} in ${ahead.files.length} file(s)${ahead.files.length ? `: ${ahead.files.slice(0, 15).join(", ")}${ahead.files.length > 15 ? `, +${ahead.files.length - 15} more` : ""}` : ""}`);

h("Hosting and runtime");
const rt = page("cloud-run-runtimes")?.text.replace(/\s+/g, " ");
if (hosting) {
  const runtime = `nodejs${hosting.node}`;
  const dates = rt?.match(new RegExp(`${runtime}\\b(.{0,200})`))?.[1].match(/\d{4}-\d{2}-\d{2}/g)?.slice(0, 2);
  if (dates) out.push(`- Node ${hosting.node} (package.json engines): deprecated on Cloud Run ${dates[0]} (${Math.round((Date.parse(dates[0]) - Date.now()) / 864e5)} days), decommissioned ${dates[1]}`);
  else failed.push(`Runtime dates: ${runtime} not found on the Cloud Run page`);
  for (const r of hosting.rollouts) {
    const state = r.run ? r.run.conclusion || r.run.status : "NO ROLLOUT FOUND";
    out.push(`- ${r.branch} ${r.sha} on ${r.project}: ${state}${r.run?.at ? ` (${r.run.at.slice(0, 16).replace("T", " ")} UTC)` : ""}`);
    if (state !== "success") flags.push(`ROLLOUT: ${r.branch} ${r.sha} is ${state}`);
  }
}
for (const s of sites || []) {
  out.push(`- ${s.env} health: ok=${s.ok} aiMock=${s.aiMock} authMode=${s.authMode} plusMode=${s.plusMode}`);
  if (!s.ok || s.aiMock) flags.push(`HEALTH: ${s.env} ok=${s.ok} aiMock=${s.aiMock}`);
}

h("Vendor pages: lines added since the last saved state");
for (const p of pages.filter(Boolean)) {
  if (!p.added) { out.push(`- ${p.key}: nothing to compare with`); continue; }
  out.push(`- ${p.key}: ${p.added.length} added, ${p.removed} removed (${p.url})`);
  for (const l of p.added.slice(0, SHOWN_LINES)) out.push(`  + ${l.slice(0, 260)}`);
  if (p.added.length > SHOWN_LINES) out.push(`  ... ${p.added.length - SHOWN_LINES} more added lines NOT SHOWN: read the page itself`);
}

console.log(`# Pinneds weekly upkeep check, ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`);
console.log("\n## Flags");
console.log(flags.length ? flags.map((f) => `- ${f}`).join("\n") : "- none");
console.log("\n## COULD NOT CHECK");
console.log(failed.length ? failed.map((f) => `- ${f}`).join("\n") : "- nothing: every check ran");
console.log(out.join("\n"));

if (savePath && saved === null && failed.some((f) => f.startsWith("Saved state"))) {
  // Writing now would drop last week's lines and hide what changed since.
  console.error("state NOT saved: last week's state could not be read");
  process.exitCode = 1;
} else if (savePath) {
  // A page that could not be read keeps its old lines, so its changes still show next week.
  const now = new Map(baseline);
  for (const p of pages.filter(Boolean)) now.set(p.key, p.hashes);
  writeFileSync(savePath, [...now].flatMap(([k, set]) => [...set].map((x) => `${k} ${x}`)).join("\n") + "\n");
}
