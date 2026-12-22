# Run isolated agent-parity acceptance

Run `node scripts/agent-parity-acceptance.mjs` once from the project root, using the parent’s foreground/background supervisor with a **15-minute total deadline**. This harness verifies the actual implementation with synthetic data; it is not a production migration or paid-model acceptance.

## Before running

- `.tmp-agent-parity-acceptance` must not exist. Existing partial or completed runs are refused; there is no resume, reset or automatic deletion.
- Loopback ports **55558** (PostgreSQL) and **3158** (Next) must be free.
- PostgreSQL 15 `initdb`, `pg_ctl`, `createdb` and `psql` must already be on PATH.
- Root `node_modules` must already contain Prisma CLI/client, the PostgreSQL adapter, pg, Next and Better Auth. The generated client must already support the foundation models. The identity repository uses raw SQL and does not require regeneration.
- `.tmp-agent-e2e/browser/node_modules/playwright` and its matching installed browsers in `.tmp-agent-e2e/browser-cache` must already exist. These are reused read-only; the old cluster is never accessed.
- `agent-python/.venv/Scripts/python.exe` (Windows), or `.venv/bin/python` (other platforms), must already contain the declared Python dependencies. No dependency installation is performed.

A missing prerequisite fails its single attempt. Do not substitute a real database, provider credentials, another port or an external scratch directory.

## What the runner does

1. Exclusively creates the new directory, synthetic owner marker and sanitized runtime home/temp directories.
2. Copies actual `src`, `public`, `config` and the explicit app config/package files. It excludes environment/credential files and source symlinks. The sole deliberate junction is read-only reuse of the existing `node_modules`; no install or Prisma generation runs.
3. Generates baseline SQL from the current complete Prisma schema **minus all five agent models**, using an explicit isolated Prisma config. Applies the actual foundation and identity migration SQL unchanged, then seeds synthetic accounts using Better Auth hashing.
4. Starts a fresh loopback-only PostgreSQL cluster, executes the real `ConfigurationService` and raw-SQL configuration repository against it, then starts a staged custom Next development server and executes real browser/Server Action/authenticated bootstrap flows.
5. Replays the actual serialized authenticated bootstrap snapshots through Python `Bootstrap` and `Agent`, mocking model transport and replaying platform responses. No provider is instantiated.
6. In `finally`, stops only the application child it created and the marker/PID/port-checked owned cluster. It preserves all generated evidence for inspection.

Subprocesses use file stdout/stderr and finite deadlines; there are no setup retries or service restarts. TCP startup readiness polling does not repeat setup or mutations. The normal work budget is 14 minutes plus one minute reserved for cleanup. An external hard kill or machine shutdown cannot guarantee `finally`; inspect the owner/evidence files rather than rerunning or adopting the directory.

## Read the result

All setup/runtime output is under `.tmp-agent-parity-acceptance`:

| Evidence | Meaning |
| --- | --- |
| `acceptance.json` | Overall status, exact child commands/log paths, per-probe result, elapsed time and service cleanup |
| `commands.jsonl`, `*.stdout.log`, `*.stderr.log` | Finite subprocess execution evidence |
| `database.json` | Real concurrency/CAS, validation, history immutability, constraints and SQL whitespace blockers |
| `browser.json`, `browser.png` | Real UI/auth/action flows and final screenshot |
| `wire.json` | Synthetic authenticated bootstrap responses consumed by Python; never cookies or login bodies |
| `baseline.sql`, migration copies | Baseline and unchanged migration inputs; not the full historical migration chain |

Exit zero requires every probe to pass. In particular, **NBSP/BOM SQL validation mismatch is a concrete acceptance blocker**, reported in `database.json`; the harness does not modify the production validator or migration. Database-probe failure does not suppress browser evidence when setup remains usable. Python runs only after complete browser wire capture.

## Spec coverage and remaining limits

| Spec | Behavioral proof attempted |
| --- | --- |
| S1 | Reusable verification of the requested dashboard implementation, not new production features |
| S2 / stage 1 | Concurrent first-write and later CAS; exact stale/confirmation rejection with unchanged public service snapshots; save/publish/restore; immutable history trigger; FK/check constraints |
| S2 / stage 2 | Real dirty/saved/published distinctions; explicit confirmations; browser version conflict; restore retains saved draft and local editor independently; real login and independently denied Server Action replays |
| S2 / stage 3 | Actual authenticated published-only bootstrap → serialized wire → Python validation and conversation pin/reset/new actor/enablement revocation before dispatch |
| S3 | Five fields, Unicode maximum boundaries and overflow, required whitespace including SQL NBSP/BOM parity |
| S4 | Disposable project-only data; actual cross-component transitions; no paid model calls, WhatsApp integration or login replacement |

These are **attempted proofs until the parent runs the harness and inspects its evidence**. Guard tests and syntax checks alone do not establish functional acceptance.

Remaining limits: no live Python HTTP/cookie session (captured actual wire is replayed); no paid model transport; no comparison with the reference agent’s conversation cycle; no full historical migration-chain replay; no new TypeScript check (parent-owned). The fresh database probe creates publications before the browser starts, so pre-first-publication legacy bootstrap and the 8,000-character legacy transition remain covered by existing unit suites, not this browser run. SQL trigger coverage exercises rejected UPDATE, not DELETE. Browser authorization replay covers the save action; publish/restore authorization remains shared-service/unit coverage, not separate unauthorized browser replays.

## Short checks (no services)

```sh
node --test tests/agent-parity-acceptance.test.mjs
node --check scripts/agent-parity-acceptance.mjs
node --check tests/agent-parity-acceptance.test.mjs
node --check tests/agent-parity-database.mjs
node --check tests/agent-parity-browser.mjs
```

`node scripts/agent-parity-acceptance.mjs --guard-only` validates the public invocation without loading dependencies, writing files or opening ports.
