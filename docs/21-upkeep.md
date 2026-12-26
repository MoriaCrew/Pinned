# 21. Weekly upkeep

_Operators only. How the hosted service stays current and patched without anyone having to
remember it._

Once a week an unattended run checks the stack, updates it, and ships the result to
production by itself (operator decision, Dec 25 2026). It asks for help only for the cases in §4. It works from
a clean clone with a GitHub login: no Google Cloud, Stripe or Meta credential, by design.

## 1. Measure

```sh
npm run upkeep:check
```

`scripts/upkeep-check.mjs` reports npm advisories on `dev` and `main`, open Dependabot and
secret alerts, open pull requests, direct dependencies that are behind, the Meta model IDs in
use against the ones Meta lists, the last App Hosting rollout of each branch, the end dates of
the Node runtime, site health, and the lines added to the Meta, Firebase and Cloud Run pages
since the last run. A check that could not run is listed as such, never as clean.

Last week's pages are remembered on the branch `upkeep-state` (one short hash per line, never
the vendors' text). Save the new state only after the week's report is out:
`npm run upkeep:check -- --save-state vendor-pages.txt`, then commit that file to the branch.

## 2. What it may ship without asking

- Updates of npm packages and GitHub Actions, major versions included once their breaking
  changes were read and the code adapted.
- Fixes for security advisories.
- Code changes that a Firebase, App Hosting, Cloud Run or Next.js change requires.
- A newer Meta model, after the comparison in §5.

A package version must have been public for 7 days, one run cycle, before it is taken
(`npm update --before=<date>`): a hijacked release is usually found within days, and this
pipeline ends in production. The one exception is a version that fixes an advisory. Installs
run with `--ignore-scripts`.

## 3. The way to production

Each step must pass before the next. A result that cannot be read counts as failed.

1. **Pull request to `dev`**, one per topic, with its own Linear issue. Locally: typecheck,
   tests, `i18n:check`, build. On GitHub: `check`, `gitleaks (full history)` and
   `Cursor Bugbot` finished green on the head commit, every review thread answered and
   resolved. Then squash-merge, pinned to the checked commit.
2. **The dev site.** The check run `App Hosting - Rollout (moriacrew-pinned-dev/…)` on the
   merged commit is `success`; the smoke in [`DEPLOY.md`](DEPLOY.md) §5 matches; the landing,
   `/new` and `/models` load at phone width with their pictures (give the landing a few
   seconds, it animates in) and no console error other than the 401 of `/api/me`, the normal
   answer to a signed-out visitor; and one live pass works:
   ```sh
   SEED_BASE_URL=https://dev.pinneds.com npm run seed:demo -- --check   # AI_CHECK=ok
   ```
   It makes a throwaway board from two synthetic photos, composes one scene and deletes the
   board. A collage counts as a failure: the app shows one when Muse Image does not answer.
   `AI_CHECK=no-allowance` means that this address used up its free boards on the site, which
   proves nothing either way: on dev, wait for a pass; on production, where 3 boards a week
   are free, it is no reason to roll back when dev passed on the same files. Report it as
   not checked.
3. **Promotion** as in `DEPLOY.md` §4: a branch cut from `main` whose files equal `dev`'s,
   `i18n:check -- --strict`, the same three checks, squash-merge pinned to the checked commit.
   Only if every commit that `dev` has over `main` is upkeep, docs or tests. If product work is
   waiting on `dev`, it is not the weekly run's to release: leave the promotion to the operator.
4. **The live site.** The rollout check for `moriacrew-pinned-prod` is `success` on the new
   `main` commit, then the smoke and one `--check` pass on `https://pinneds.com`.

**Rollback.** A failed build changes nothing: the previous version keeps serving, so fix it on
`dev`. If the new version is live and step 4 fails twice in a row, restore the previous `main`
commit's files on a branch from `main` and merge it through the same checks, confirm the site,
then revert the change on `dev` so that it cannot ship again next week. An operator can roll
back faster in the console (`DEPLOY.md` §8, "Bad release").

## 4. When it must stop and ask

- A secret, key, login, console, billing, DNS, IAM or repository setting has to change. The
  Node runtime is one: the backend setting in the Firebase console and `engines.node` must
  move together.
- The Stripe SDK or the pinned Stripe API version. Billing is live and only a purchase
  proves it works ([`15-board-plus.md`](15-board-plus.md), "API version").
- Personal data would be handled on new terms: a model outside Standard mode, a `*-contributor`
  model, or an endpoint without the storage options used today ([`19-meta-models.md`](19-meta-models.md)).
- A higher list price per unit, or a raised budget, limit or quota.
- Product work is waiting on `dev` (§3, step 3).
- The live site is broken and the rollback did not fix it, or a secret may have leaked.
- The same problem is still unsolved after an honest attempt. Never weaken a test, a check or
  a rule to get past it.

Everything that does not depend on the blocked item still ships.

## 5. A newer Meta model

A new ID is often not a drop-in: compare the endpoint, request shape, reference images, sizes,
price and storage options with `src/gateway/meta-gateway.ts` first.

1. Before the change, make scenes on the dev site from the synthetic photos in
   `eval/fixtures/studio/` with the current model and keep them as the reference.
2. Change the model in a pull request with contract tests, `src/gateway/costs.ts`,
   `docs/19-meta-models.md` and the `/models` page. Merge to `dev`.
3. Repeat the same photos and prompts on the dev site. The new model must be no worse on what
   [`../eval/studio-findings.md`](../eval/studio-findings.md) measured for its role: things
   recognisable and complete, usable cut-outs, refusals, waiting time. Record the numbers there.
4. No worse: promote. Worse or unclear: set the old model back on `dev` and report.

Live calls go through the dev site only, so its daily AI budget
(`AI_DAILY_BUDGET_USD` in `apphosting.dev.yaml`) is the spending limit. Production gets the one
`--check` pass per promotion.
