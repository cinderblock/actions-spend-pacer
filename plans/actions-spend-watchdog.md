# GitHub Actions spend watchdog

## Goal

Keep GitHub Actions spending on a **running allowance** (default $1 × day of month) by
disabling workflows in governed private repos when month-to-date net spend is over the
allowance, and re-enabling **only the workflows it disabled itself** once the allowance
catches up. It sits in front of the account's "stop usage" budget (raised from $20 to $35
for November 2026 by the user), which halts
*every* hosted job (ops deploys included) until the month resets.

Built from day one as a **public, reusable** action + reusable workflow that anyone can drop
in; `cinderblock` is the first user.

Background: the ops thread "Boot-check app images before Renovate deploys them"
(`t3-thread://v2/ab3781d7-a1dd-4bbb-b3e9-6331e19b7569/...`), plan
`C:\Users\camer\.t3\worktrees\ops\renovate-app-smoke\plans\renovate-app-smoke-check.md`.

## Environment / context

- Local repo: `C:\Users\camer\.t3\scratch\2026-11-11-build-a-github-actions-spend-f25b2def`
  (`git init`, branch `master`). **Not on GitHub yet**; creating the repo needs a yes.
- Tooling: gh 2.83.2 (logged in as `cinderblock`, classic-style `gho_` token with `repo`,
  `user`, `workflow`), Bun 1.4.2, Node 26.12.1. Windows 11, local zone America/Los_Angeles.
- Billing data is per **UTC** day; the month boundary is UTC midnight.
- Account: 59 non-archived private repos, 43 workflows across 16 of them (all `active` as of
  2026-11-10 6:55 PM PST (02:55Z Nov 11)). Inventory command is in Findings.

## Decisions already made (don't re-ask)

- Running allowance, not a per-day cap: `allowance = rate × UTC day-of-month`
  (or `monthly × day / days_in_month`). Compare against month-to-date **net** Actions spend.
- Over → `PUT .../actions/workflows/{id}/disable` on governed workflows; in-progress runs
  finish. Under again → re-enable only what the watchdog disabled. Never re-enable a
  workflow the user disabled. Optional allow-list of never-pause workflows.
- Lives in a public repo so its standard-runner jobs are free and keep running after the
  hard stop trips (claim to be verified, see Open questions).
- Own fine-grained PAT: user **Plan: read** + repository **Actions: read and write** on the
  governed private repos only. Stored as a secret in the watchdog repo.
- Runs every few hours; soft cap; the $20 hard stop stays as backstop.
- Notifications: job summary + issue/comment in the watchdog repo; optional webhook.
- Every outward step is staged for an explicit yes: repo creation, token, secret, enabling
  the schedule, first live (disabling) run, Marketplace/README/announcement.
- Nothing is disabled on `cinderblock` until a dry run has been shown and approved.
- Don't edit ops or apitorrent workflows; only toggle via the API, only after a yes.
- Bun for dev/test (`bun.lock` committed); the action itself runs on GitHub's Node runtime.

## Answers recorded (2026-11-10 ~7:15 PM PST (03:15Z Nov 11))

- **Name approved:** `cinderblock/actions-spend-pacer`. Layout approved as proposed. **License: MIT.**
- **Hard-stop verification is low priority.** The user's aim is preventing runaways (coming
  back to a $200 bill), not perfect uptime. Observe passively; no controlled budget test.
- **No permanent allow-list for ops deploys.** Instead a **manual override** an agent can apply
  on the user's explicit instruction for rare cases (time-limited, see design).
- **Governed set: all private repos**, until decided otherwise.
- **Resume headroom: $0.50.**

## Goal clarified (2026-12-05)

User: "The goal is to be able to keep using the free tier over the whole month." So the pacer
now paces **private-repo gross minutes against the free quota** (`measure: gross`,
`monthly-budget: 12`, ≈ $0.39/day in a 31-day month), replacing $1/day of net spend.
Evidence (billing API, private repos only, storage excluded): Nov gross $43.67, net $22.86;
the quota ran out on Nov 7 when cumulative gross reached ~$13 → quota ≈ $12 (2,000 min × $0.006).
Plan `free`. Dec 1–5 gross $0.93 vs $1.94 line. Public-repo minutes show as fully discounted.

## Answers recorded (2026-11-11 ~7:15 PM PST (03:15Z Nov 12))

- **GitHub budget raised to $35 for November** by the user. Hard stop no longer imminent.
- **Keep pacing tight**: stay at $1/day so the user can feel how it works. Pauses lasting a
  day are acceptable, since an agent can apply an override on request.
- **Grant "a little extra"** so jobs aren't expected to be paused at go-live. Size it at
  go-live: whole dollars just covering spend minus allowance, plus about $1. At 2026-11-11
  7:16 PM PST (03:16Z Nov 12) that is $9 ($20.19 spend vs $12 allowance → $21 line).
  Recorded only once the state store exists (it lives in the state issue).
- **Public repo creation approved** (`cinderblock/actions-spend-pacer`). Before the first push,
  one private repo name with its spend was scrubbed from the unpublished local history.

## Design (approved; details may evolve)

### Name

**`cinderblock/actions-spend-pacer`**, Marketplace title "Actions Spend Pacer".
"Pacer" says what it does (keeps spend on a pace line) where "watchdog" suggests a kill
switch. No existing repos use the name. Fallback: `actions-spend-watchdog` (also unused).
`actions-watchdog` is taken in spirit by three unrelated repos and would be confusing.

### Packaging

1. **JS action** (`action.yml`, `runs.using: node24`, bundled `dist/index.js`) holding all
   logic. TypeScript, built with `bun build --target=node`; `dist/` committed (standard for
   JS actions), CI fails if `dist/` is stale.
2. **Reusable workflow** `.github/workflows/pacer.yml` (`on: workflow_call`) wrapping the
   action with `concurrency` and the right `permissions`, for the one-file setup.
3. **CLI entry** (`bunx actions-spend-pacer --dry-run`, same core) so anyone (including us,
   now) can dry-run locally with their own gh token before creating anything. This is how
   milestone 2 runs without any outward step.
4. This repo's own caller workflow `.github/workflows/watchdog.yml` (cron) for `cinderblock`.

### Layout

```
action.yml                    # JS action metadata + inputs
src/
  allowance.ts                # pure: allowance(date, rate|monthly), resume threshold
  billing.ts                  # fetch MTD net spend (user or org), per-repo breakdown
  workflows.ts                # list governed repos/workflows, disable/enable
  state.ts                    # state model + (de)serialise from the status issue
  plan.ts                     # pure: decide pause/resume set from spend, state, inventory
  notify.ts                   # job summary, issue comment, optional webhook
  main.ts                     # action entry
  cli.ts                      # local CLI entry (dry run by default)
test/                         # bun test: allowance math, plan/bookkeeping, state parsing
dist/index.js                 # bundled action (committed)
.github/workflows/
  pacer.yml                   # reusable workflow (workflow_call)
  watchdog.yml                # cinderblock's own schedule (starts dry-run, schedule off)
  ci.yml                      # typecheck, test, dist-up-to-date
plans/actions-spend-watchdog.md
README.md  LICENSE  ISSUES.md
```

### Inputs (action and reusable workflow)

| Input | Default | Meaning |
| --- | --- | --- |
| `token` | (required) | Fine-grained PAT (secret) |
| `owner` | repo owner | User or org whose spend is governed |
| `owner-type` | `user` | `user` or `org` (org needs Org Administration: read) |
| `daily-rate` | `1.00` | Allowance per UTC day, USD |
| `monthly-budget` | — | Alternative: prorated monthly amount (mutually exclusive) |
| `resume-headroom` | `0` | Resume only when spend ≤ allowance − headroom |
| `repos` | `all-private` | `all-private` or newline list of repo names |
| `allow-list` | — | `repo` or `repo/workflow-file.yml` never paused |
| `include-dynamic` | `false` | Also govern `dynamic/...` workflows (Copilot agent etc.) |
| `mode` | `dry-run` | `dry-run` or `live`; live must be opted into |
| `state-issue-title` | `Actions spend pacer status` | Status/state issue in the running repo |
| `webhook-url` | — | Optional POST of a JSON event on pause/resume |

### Decision logic (per run)

1. `spend` = Σ `netAmount` of `product == actions` items for the current UTC year/month
   (always pass `year` and `month`).
2. `allowance` = rate × day (or prorated monthly).
3. If `spend > allowance`: pause every governed workflow that is `active`, not allow-listed,
   not dynamic (unless opted in). Record each in state. Workflows already disabled (any
   state) are never recorded, so a manually disabled one is never re-enabled later.
4. If `spend ≤ allowance − headroom` and state has paused workflows: for each, re-enable
   only if it is still `disabled_manually`; if someone already re-enabled it, or it was
   deleted, just drop it from state. Remove from state on success.
5. New month: spend resets, so step 4 resumes everything automatically.
6. Any state parse error or API ambiguity → fail closed: make no changes, report loudly.

### State: a status issue in the watchdog repo (recommended)

One open issue (labelled `spend-pacer`) holds the state as a fenced JSON block inside a
hidden HTML comment in its body, plus a human-readable table of what is paused. Each pause
or resume posts a comment, so the issue is both the durable state **and** the notification
channel (GitHub emails/pushes the repo owner).

Why not the alternatives:
- **Committed JSON file**: needs `contents: write`, adds commit noise every pause/resume,
  can race with pushes, and for adopters means the watchdog writes to their default branch.
- **Repo variables**: `GITHUB_TOKEN` cannot write variables, so the PAT would need an extra
  permission on the watchdog repo (widening it); invisible to the user.
- **Issue**: `GITHUB_TOKEN` with `issues: write` is enough (no PAT widening), visible,
  hand-editable (delete an entry to keep that workflow off), and works the same for
  adopters. Concurrency group on the workflow serialises runs so there is no race.

### Manual override (user decision: replaces a permanent ops allow-list)

`overrides` in the state: `{ match, until, reason }` using allow-list match syntax. While
unexpired, matching workflows are never paused, and a matching paused workflow is resumed on
the next run regardless of spend. CLI: `actions-spend-pacer override ops/deploy.yml --for 4h
--reason "..." --now` (`--now` re-enables immediately). Agents only use it on the user's
explicit instruction. Expired overrides are pruned.

### Grants: temporary extra allowance (user asked 2026-11-11)

`grants` in the state: `{ amount, month: "YYYY-MM", until?, reason?, at }`. Effective allowance =
rate × day + active grants. A grant only counts in the UTC billing month it was made, optionally
ending sooner (`--for 3d`), and is pruned after. This is the pacer's own accounting; GitHub's budget
and hard stop are unchanged. CLI: `grant 5 --reason ... [--for 3d]`; `run --grant 5` previews one
in a dry run without recording it. State written before grants existed still loads (`grants`
defaults to `[]`). Bounded, unlike an override, so it keeps runaway protection.

### Write ordering (crash safety)

Pause: record intent in state → persist → disable. A recorded-but-still-active workflow is
dropped on the next run. Resume: enable → remove from state → persist. A resumed-but-still-
recorded workflow is seen as `active` and dropped. Neither order can re-enable something the
user disabled by hand, and neither leaves a pacer pause unrecorded.

### Privacy in a public repo (found during design; needs user decision)

Run logs, job summaries and issues in a public repo are public. Writing governed private repo
names / workflow names there leaks them (one private repo's name even looks like a token).
Design: `redact` input (default `auto` = on when the running repo is public) replaces names with
stable opaque labels (`repo-3f9a2c`, workflow id) in logs, summaries and the issue. The state
must still hold real names to re-enable, so it goes either (A) in an issue on a **private**
`state-repo` (PAT gains Issues: read/write on that one repo; no Actions minutes needed for it),
or (B) encrypted in the public issue with a key secret. Recommendation: A.

### Extras worth building in

- **Keepalive.** GitHub auto-disables scheduled workflows in *public* repos after 60 days
  without repo activity. The pacer repo will be quiet, so the action re-enables its own
  workflow via the API (`GITHUB_TOKEN`, `actions: write`) which resets that timer.
- **Token expiry warning.** Read the `github-authentication-token-expiration` response
  header; warn in the summary/issue 14 days ahead.
- **Spend breakdown in the summary**: per repo and per SKU, plus days until the allowance
  catches up at zero further spend.

## Findings / gotchas

- **Billing endpoint permission (verified in docs):** `GET /users/{u}/settings/billing/usage`
  and `/usage/summary` are under *User permissions → Plan: read*. Org equivalents are under
  *Organization permissions → Administration: read* (broader; document it). Source:
  docs.github.com "Permissions required for fine-grained personal access tokens".
- **Workflow toggle permission (verified in docs):** list = Actions: read; disable/enable =
  Actions: write. States: `active`, `deleted`, `disabled_fork`, `disabled_inactivity`,
  `disabled_manually`. Disabling sets `disabled_manually`, so the API can't tell the
  watchdog's disables from the user's; hence the state record.
- **Detailed vs summary endpoint agree.** On 2026-11-10 6:55 PM PST (02:55Z Nov 11): detailed
  items sum to **$16.53** net for Actions; `/usage/summary?product=actions` gives $16.51
  (9.45 Linux + 4.03 macOS + 3.03 Windows; rounding). Use detailed for the per-repo
  breakdown; summary is a cheap cross-check.
- **Month-to-date by repo (net):** apitorrent $9.43, ops $6.77, one other repo $0.34, everything
  else $0. By UTC day: Nov 7 $0.97, Nov 8 $0.08, Nov 9 $2.00, Nov 10 $9.94, Nov 11 $3.54 (so far).
- **Consequence today:** allowance on Nov 11 (UTC) is $11; spend is $16.53, **$5.53 over**.
  A live run now would pause governed workflows until ~Nov 17 (UTC) even with zero further
  spend, which includes ops Server Deploys unless allow-listed. See Open question 2.
- **Dynamic workflows** (`dynamic/dependabot/...`, `dynamic/copilot-*`) show in the list API.
  Dependabot is documented as free; Copilot cloud agent runs consume Actions minutes. Default
  to skipping `dynamic/` paths; whether the API can disable them is untested.
- **Docs are ambiguous on whether a tripped "stop usage" budget blocks free public-repo
  standard runs.** Billing docs say public standard runners are free and "do not reduce
  included usage"; budget docs say an exhausted Actions budget blocks "all GitHub-hosted
  runners". Neither settles it. Must be verified by observation (Open question 1).
- **User endpoint docs** carry stale wording about Copilot-only applicability and the
  "enhanced billing platform"; in practice it returns all products for this account.
- **Dry run 2026-11-10 7:26 PM PST (03:26Z Nov 11):** spend $16.53 vs $11 → over $5.53; would pause
  34 workflows across 16 repos, including all 10 non-dynamic ops workflows, apitorrent CI/Release,
  and 8 upptime cron workflows (uptime monitor, $0 spend). MTD crossed the allowance on Nov 10
  (UTC): $12.99 vs $10.
- **2026-11-11 3:55 PM PST (23:55Z):** spend is **$19.75**, so the $20 hard stop is about to trip.
  Dry run now lists 32 workflows to pause (was 34). A $5 grant would make the line $16 (still over $3.75).
- `dist/index.js` is 0.76 MB, mostly `@actions/core`'s HTTP client. Acceptable.
- Python `open(p,'w')` then a failing `write` (cp1252 can't encode `→`) **truncates the file**.
  Use `encoding='utf-8'` or the Edit tool.
- Inventory command (read-only):
  `gh repo list cinderblock --visibility private --limit 300 --json name,isArchived` then
  `gh api repos/cinderblock/<r>/actions/workflows`.

- **2026-11-29 11:28 PM PST (07:28Z Nov 30):** spend **$34.06** vs $30 allowance (day 30), over
  $4.06; GitHub budget is $35. Dry run would pause 34 workflows until the Dec 1 reset
  (4:00 PM PST Nov 30). Recommended to user: schedule on in dry-run now, go live after the reset.
- **Bun 1.4.4 `fetch` fails TLS to api.github.com on noook** (`EPROTO: The TLS handshake failed.
  Does the server speak TLS on this port?`); curl, gh and Node 26 work. Local CLI workaround:
  `bun build src/cli.ts --target=node --format=esm --outfile $TEMP/pacer-cli.mjs` then
  `node $TEMP/pacer-cli.mjs run ...`. (`node src/cli.ts` fails: type stripping rejects
  constructor parameter properties.) The action runs on Node in GitHub, so it is unaffected.

## Implementation notes

- Code: `src/` (allowance, plan/decide, state, store, billing, workflows, report, run, config,
  main = action entry, cli = local entry). Tests in `test/`. `bun run check` = typecheck + test + build.
- Local dry run: `bun src/cli.ts run --owner cinderblock --timezone America/Los_Angeles`
  (add `--redact` to see what a public repo would show, `--json` for machine output).
- `watchdog.yml` (cinderblock's caller) is committed with the **cron commented out** and
  `mode: dry-run`; pushing it does not start a schedule.
- The reusable workflow references `cinderblock/actions-spend-pacer@v1`, so it only works
  once a `v1` tag exists. `watchdog.yml` uses `./` (checkout) to dogfood master instead.
- Behaviour decided while testing: a pacer-paused workflow re-enabled by hand is forgotten;
  if still over budget it is paused again on that same run (consistent, not "skip once").
  Overrides are the supported way to keep something running.

### Status-issue checkboxes (user said "sure", 2026-11-13)

The status issue ends with a Controls list: `- [ ] Run <wf> for 4h` per paused workflow
(tick → a `control-hours` override, so the next run resumes it) and `- [x] Override … until …`
per active override (untick → it ends). Each line carries an opaque key in a hidden comment
(`pacer:resume:repo-<hash>-<id>`, `pacer:override:<hash>`), so no names leak in a public issue.
Saving re-renders the boxes, which consumes the ticks. Code: `src/controls.ts`.
Ticks only act on the next run; the issue is in ops and the pacer runs in the public repo, so an
issue edit can't trigger it directly. Proposed: run the pacer hourly (free in a public repo).

### Renovate tick-triggered run (user: "that's reasonable", 2026-11-13)

Idea: have ops `renovate.yml` also run when the dependency dashboard (ops#11) is edited by the
user, so a tick acts at once. It's an ops change: belongs to the ops/Renovate work, needs the
user's yes on the exact diff. Each run processes the whole ops repo, not only the ticked item.

Applied 2026-12-07 (user yes): ops `4e9bcc6e`, pushed; no ops workflow runs on that path. Dashboard is ops#11, author
`cinderblock-renovate[bot]`, boxes look like `- [ ] <!-- approve-branch=… -->`. An ops-only run
takes ~2 min (≈ $0.012). The job filter skips Renovate's own dashboard rewrites (no loop) and the
pacer's status issue (different author):

```yaml
on:
  # A tick on the Renovate dashboard acts now, not at the next scheduled run.
  issues:
    types: [edited]
jobs:
  renovate:
    if: >-
      vars.RENOVATE_APP_CLIENT_ID != '' && (github.event_name != 'issues' || (
      github.event.issue.user.login == 'cinderblock-renovate[bot]'
      && github.event.sender.login == github.repository_owner
      && contains(github.event.issue.body, '- [x] <!--')))
```
Plus the header comment: "a dashboard tick" joins the ops-only runs.

## Plan / steps

1. Plan doc + proposed name/layout → user yes. **Done.**
2. Scaffold repo locally (TS, bun test, action.yml), allowance + plan logic with tests. **Done** (`9cd4e20`).
3. Billing + workflow inventory + CLI dry run against `cinderblock` using the local gh token
   (read-only). **Done; shown to user.**
4. **← current.** Public GitHub repo created and pushed (approved). Next, each needing a yes: create fine-grained PAT (user does this, steps one at a
   time); set secret; caller workflow in dry-run mode, schedule on. Each needs a yes.
5. Observe scheduled dry runs; get yes for `mode: live`.
6. Public polish: README (setup, token steps, lag/soft-cap honesty), license, CI, release tag,
   Marketplace listing, optional blog post. Each publication needs a yes.

## Progress log

- [x] Docs research: billing permissions, workflow API, public-repo billing
- [x] Read-only snapshot of MTD spend and private-repo workflow inventory
- [x] Local repo initialised (`master`)
- [x] Name + layout approved (MIT, all private, $0.50 headroom, override not allow-list)
- [x] Core logic + tests (42 passing; typecheck, build clean), `9cd4e20`
- [x] Local dry run shown to user (2026-11-10 7:26 PM PST (03:26Z Nov 11)): would pause 34 of 43
      workflows; 9 dynamic skipped; resumes 2026-11-18 UTC at zero further spend
- [x] Grants (extra allowance, own accounting), 47 tests passing
- [x] User reviews dry run and answers the state-location question
- [x] GitHub repo created and pushed (approved 2026-11-11)
- [x] State location chosen: an issue in `cinderblock/ops` (user, 2026-11-13)
- [x] Status-issue checkboxes (`e3424a5`), 51 tests passing
- [x] Tokens (user created each; agent verified and saved via secret cards):
  1. Main PAT `actions-spend-pacer` (Plan: read, Actions: read/write). Verified billing summary,
     workflow list, 60 private repos visible. Expires 2027-02-27 9:09 PM PST (2027-02-28 05:09Z).
     (Form note: Plan is under the **Account** tab → Add permissions.)
  2. Saved as `PACER_TOKEN` 2026-11-29 9:09 PM PST (05:09Z Nov 30).
  3. State PAT `actions-spend-pacer-state`, ops only, Issues: read/write. Verified: ops issues 200,
     ops workflows 403, another private repo 404. Expires 2027-02-27 11:27 PM PST (2027-02-28 07:27Z).
  4. Saved as `PACER_STATE_TOKEN` 2026-11-29 11:27 PM PST (07:27Z Nov 30).
- [x] Grant at go-live: moot, went live Dec 5 under the line ($0.94 vs $1.94).
- [x] Schedule enabled in dry-run (yes 2026-12-03; pushed `e34380b`). First dispatched dry run
      2026-12-03 ([run](https://github.com/cinderblock/actions-spend-pacer/actions/runs/47333150389)):
      success; spend $0.00 net vs $4 allowance (gross $5.91 so far, all covered by included
      minutes); 60 repos, 42 workflows, 0 unreadable. Config:
      `watchdog.yml` hourly cron (`17 * * * *`), `state-repo: cinderblock/ops`,
      `state-token: PACER_STATE_TOKEN`. Scheduled runs are dry-run (`inputs.mode || 'dry-run'`).
- [x] Live mode (yes 2026-12-05): scheduled runs default to `live`; manual dispatch still
      defaults to dry-run.
- [x] Public release (yes 2026-12-07): published 2026-12-07 2:56 PM PST (22:56Z), Marketplace https://github.com/marketplace/actions/actions-spend-pacer. Gemini review applied (`819bfb4`); it also
      found the day-1 headroom trap, fixed in `2267b21`. Tags `v1.0.0` and `v1` pushed at `819bfb4`;
      draft release made. User step: publish the draft with the Marketplace box ticked.
      Not done: `gate-manager` appears once in plan history (not in the tree); removal needs a
      history rewrite, so left alone unless the user asks.

## Open questions for the user

1. ~~Spenders-only policy?~~ Answered 2026-12-07 ("do it"): `pause-scope: spenders` is the
   default (`9de1f73`): only repos that ran Actions minutes this month (any measure) are paused.
   Simulated over-budget day (`--daily-rate 0.01`, read-only): 18 workflows in 7 repos would
   pause, 18 in quiet repos left alone.
2. **Where state + detailed notifications live** given the public-repo privacy issue:
   Options laid out to the user 2026-11-11:
   (A) issue in a new private repo, e.g. `actions-spend-pacer-state`, Actions off there
   (recommended; already supported via `state-repo`/`state-token`; PAT adds Issues: read/write on it);
   (B) pseudonymous state in the public issue: HMAC-keyed repo labels + workflow IDs, resolved
   against the live inventory (needs building; names only visible via the local CLI);
   (C) encrypted state blob in the public issue, key in a secret (needs building);
   (D) Actions variable on the pacer repo (not public, 48 KB; PAT needs Variables: write;
   no notifications by itself; needs building);
   (E) accept private repo names being public (not recommended).
   **User proposed 2026-11-12: an issue in `cinderblock/ops`** (private). Checked: issues are
   enabled, and no ops workflow triggers on `issues`/`issue_comment` (cloudflare.yml and
   credential-expiry.yml only *open* issues), so pacer writes start no paid runs there. Built
   for it (`626b31e`): the issue gets real names while the public summary stays redacted, and
   `github-actions[bot]` is not trusted outside the pacer repo. Pending: one token or two
   (fine-grained PAT permissions apply to every selected repo, so Issues: write on the main
   token would cover all private repos; recommended a second PAT, ops only, Issues: read/write,
   as `PACER_STATE_TOKEN`). **User chose two tokens (2026-11-13).**

## Things not to do

- Don't call the usage endpoint without `year` and `month` (returns a misleading aggregate).
- Don't infer "watchdog disabled this" from `disabled_manually`; only trust the state record.
- Don't touch ops/apitorrent workflow files; only toggle through the API, after a yes.
- Don't create the repo, token, secret, schedule, or a live run without an explicit yes.
- Don't print private repo/workflow names in public logs, summaries or issues.
- Don't widen the PAT (no Contents, no Administration on repos) to solve state storage.
