# Disposable agent integration environment

Use this environment for authenticated agent administration acceptance with **synthetic data only**. It does not call an LLM or require production configuration.

## Prepare and run

Prerequisites: installed project Node dependencies and PostgreSQL 15 `initdb`, `pg_ctl`, `postgres`, `createdb`, and `psql` on PATH. Docker is not used. Both ports must be free.

From the repository root:

```sh
node --test tests/agent-isolated-env.test.mjs
node scripts/agent-isolated-env.mjs prepare
node scripts/agent-isolated-env.mjs status
node scripts/agent-isolated-env.mjs serve
```

`prepare` runs once, with finite subprocess deadlines. `serve` is a foreground Next development server using webpack, the staged working directory, host `127.0.0.1`, and port `3157`. Run it in a separate terminal; interrupt that terminal to stop the application. Preparation does **not** launch the app.

- Database: `postgresql://agent_test@127.0.0.1:55557/agent_e2e`
- Application: `http://127.0.0.1:3157`
- Admin: `agent-admin@example.test`
- Non-admin: `agent-parent@example.test`
- Both passwords: `Agent-Disposable-Only-2026!` (never use outside this environment)

The seed enables settings version 1 with model `gpt-4.1-mini`, minimal instructions, and approved revision 1 of **Regla sintética**: `Atendemos consultas públicas.` It includes published public and members-only blog fixtures. Passwords are hashed with `better-auth/crypto`, not through signup callbacks. No real identities, messages, or records are imported.

## Complete the narrowly eligible partial preparation

If startup already succeeded but the original `prepare` failed before database creation, the parent can explicitly authorize this one-shot continuation:

```sh
node scripts/agent-isolated-env.mjs complete
```

`complete` **does not stage files, initialize, start, restart, stop, or overwrite the cluster**. It requires the matching owner marker in `preparing` state, a running owned postmaster, and actual SQL checks of the server data directory, port, loopback listen address, account, and maintenance database. The target `agent_e2e` must be absent, not merely empty. Existing database/schema/seed state is refused. Prior evidence must state that no database/schema/seed was created.

It exclusively archives `evidence.json` to `failure-prepare.json` before proceeding; that archive prevents repeat completion attempts. Old setup logs and baseline files remain intact. It generates new `complete-baseline.prisma`, `complete.config.ts`, and `complete-baseline.sql` with explicit local Prisma configuration and SQL-file output, validates SQL, rechecks absence, then creates the database. Baseline SQL, actual feature SQL, and synthetic fixtures are applied in **one transaction**; database creation itself cannot be transactional. No automatic retry occurs after a failure.

Successful completion replaces only current `evidence.json` with readiness evidence and marks the owner `ready`. The prior failure archive remains unchanged. A failure after database creation still requires parent investigation; never rerun completion or reset the environment automatically. Completion does not exercise or validate the corrected Windows `pg_ctl start` file-stdio path; startup is not reexecuted.

## Evidence and shutdown

Preparation prints readiness only after schema application, seeding, and verification queries finish. Inspect:

- `.tmp-agent-e2e/setup/setup.log`: command arguments, exact exit status, stdout, stderr, and subprocess errors.
- `.tmp-agent-e2e/setup/evidence.json`: current readiness, baseline limitation, and synthetic verification results.
- `.tmp-agent-e2e/setup/failure-prepare.json`: exclusive archive of the failed prepare when completion is authorized.
- `.tmp-agent-e2e/setup/complete-baseline.prisma`, `complete.config.ts`, `complete-baseline.sql`: completion-only schema inputs; prior baseline files are retained.
- `.tmp-agent-e2e/setup/baseline.prisma`, `baseline.sql`, `feature.sql`: applied schema inputs.
- `.tmp-agent-e2e/pg.log`: PostgreSQL server output.
- `.tmp-agent-e2e/setup/pg-control.stdout.log`, `pg-control.stderr.log`: startup command output (regular files prevent Windows child processes from retaining capture pipes).
- `.tmp-agent-e2e/owner.json`: ownership marker and preparation state.

Stop **only this database**:

```sh
node scripts/agent-isolated-env.mjs stop
```

`stop` never searches for or terminates an application process. Stop the foreground server separately first. Stopping preserves data; there is intentionally no reset, delete, general resume, or restart command. `complete` is limited to the explicitly checked pre-database partial state described above. Any existing `.tmp-agent-e2e` causes `prepare` to refuse without changing it, including a partial preparation. Investigate failures once from the evidence; do not retry preparation against that directory or reuse another disposable cluster.

## Isolation boundaries

The helper never imports root Prisma configuration, dotenv, application auth callbacks, or production environment files. It constructs a child environment from OS executable/temp variables and explicit synthetic database/auth/URL settings only. Inherited provider credentials, tracing, proxy configuration, `NODE_OPTIONS`, PostgreSQL overrides, and application settings are dropped.

Prisma runs from the isolated setup directory with an explicit generated config containing no dotenv import. Next runs from `.tmp-agent-e2e/app`, staged from `src`, `public`, `config`, and an explicit list of package/Next/TypeScript/PostCSS config files. Files beginning `.env`, `.git`, `.next`, `node_modules`, and source symlinks are excluded at every copied level. The only intentional junction is staged `node_modules` pointing at existing project dependencies. No dependency installation or Prisma generation modifies the shared dependency directory.

The database binds only loopback. Its new cluster accepts passwordless trust only for disposable `agent_test` connections from `127.0.0.1/32`; other TCP identities/addresses are rejected. No real passwords are used. Database commands require the exact fixed target and a matching marker; running commands additionally check the owned postmaster PID metadata. Each SQL invocation checks the connected server's data directory, role, database, port, and listen address before applying SQL. `createdb` necessarily connects to the new cluster's `postgres` maintenance database at the same fixed account/host/port after ownership checks. There is no root URL fallback. Ownership protection is an accidental-target guard, not protection against a malicious local user who can rewrite the marker and cluster files.

## Limitations

This proves a **current-schema baseline plus the actual agent feature migration**, not the full historical migration chain. The baseline is generated directly to a SQL file from current Prisma schema with exactly the three Agent models removed, and rejected if empty or unexpected; then `prisma/migrations/20261201090000_agent_foundation/migration.sql` is executed unchanged, including constraints and the immutable revision trigger.

Preparation is not authenticated browser/action acceptance, independent review, production migration approval, or provider integration proof. Those checks must run separately against the staged app. No paid/provider call is authorized. The staged application is actual application code without provider credentials, not an OS network sandbox: avoid unrelated workflows, external image URLs, and browser extensions; no claim is made that arbitrary application/browser activity cannot reach the network. No callbacks are executed by seeding. Next telemetry is disabled. Shared generated Prisma client/dependencies must already match the current schema.

All generated files and runtime evidence remain under the gitignored `.tmp-agent-e2e` directory; no production `.env`, shared server, existing cluster, or real data is changed.
