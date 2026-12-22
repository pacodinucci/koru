# Run agent acceptance against the disposable environment

`tests/agent-isolated-e2e.mjs` exercises the real Chromium dashboard forms, Better Auth cookies, framework Server Actions and agent HTTP APIs. It never prepares a database or starts the application. **Browser acceptance has not been run during runner preparation.** This covers the isolated acceptance portion of [T3 / S5](../odd/tasks/terminal-agent-foundation.md), not independent Python/provider acceptance.

## Quick path

1. Have the environment owner prepare a **fresh** synthetic database and start the staged application. Use only these fixed endpoints:

   | Target | Exact value |
   | --- | --- |
   | Application | `http://127.0.0.1:3157` |
   | Database | `postgresql://agent_test@127.0.0.1:55557/agent_e2e` |

2. Confirm the seeded accounts are `agent-admin@example.test` (admin) and `agent-parent@example.test` (parent), both with disposable password `Agent-Disposable-Only-2026!`. Settings must be enabled, model `gpt-4.1-mini`, version `1`; the only approved rule must have title `Regla sintética` and content `Atendemos consultas públicas.`. No blog fixtures are assumed: the runner inserts four synthetic posts itself.
3. After the parent confirms the isolated service is ready, run from the repository root:

   ```sh
   node tests/agent-isolated-e2e.mjs
   ```

   No environment variables or `.env` files are required. Do not use `--env-file`. The runner ignores inherited database URLs, removes non-system environment settings before loading browser/DB dependencies, and pins both targets internally. Optional `--origin` and `--database-url` arguments must equal the exact values above; aliases, alternate hosts/ports, credentials or trailing slashes are refused before network access.

Exit `0` means every assertion finished; exit `1` means refusal, missing prerequisite, assertion failure or deadline. An overall deadline of ten minutes bounds the run, including cleanup. Each browser action/navigation and HTTP request is bounded by 120 seconds; SQL queries by 30 seconds. There are no mutation or request retries. Slow first-compilation requests consume those limits.

## Prepared dependencies

Playwright `1.58.2` is installed only in `.tmp-agent-e2e/browser/node_modules/playwright`; Chromium and companion binaries are in `.tmp-agent-e2e/browser-cache`. The runner resolves `pg` from the existing root dependencies. Neither root package manifest nor lockfile is changed.

Preparation used a clean, whitelisted child environment and a bounded npm prefix install (`--ignore-scripts --no-audit --no-fund`, prefix/cache inside `.tmp-agent-e2e/browser`), followed by the local Playwright CLI's `install chromium`. Do not run a root install or reuse personal npm credentials to repair dependencies. Browser temporary data and downloads are redirected into `.tmp-agent-e2e/browser-cache`; evidence is restricted to `.tmp-agent-e2e/evidence`.

## Checks and evidence

| Area | Assertions |
| --- | --- |
| Authentication | Better Auth sign-in establishes cookies used by actual Chromium pages; anonymous and parent calls to both APIs return exact sanitized 401/403 errors, no record data, and no agent state changes. |
| Settings | Real dashboard form saves enabled/model/instructions and increments version once. |
| Knowledge | Real forms create an unpublished draft, explicitly approve revision 1, edit revision 2 while retaining approved revision 1, then revoke. Bootstrap is checked after each step; SQL confirms immutable revision history. |
| Framework Origin guard | Capture a successful create form's actual POST body and action marker; replay with the same authenticated cookie jar and changed Origin. Require 403/500 rejection, unchanged bootstrap and exact equality of every agent settings/knowledge/revision row and counter. Using create avoids stale CAS hiding a missing Origin check. |
| Public tool | Synthetic public/draft/member/future posts establish exact safe projection, HTML-stripped excerpt and publication filtering; no real post fixtures needed. |
| Strict input | Extra/unknown fields/tools, duplicate JSON keys, malformed JSON, blank/oversized query, invalid limit types/range, oversized body and wrong Origin return exact errors without stored agent-state/counter effects. |

The final console line is a short JSON result. Detailed checkpoint names and elapsed time go to `.tmp-agent-e2e/evidence/acceptance.json`; the synthetic admin page after revocation is captured as `admin-after-revoke.png`. No cookies, auth response bodies, action payloads or environment dumps are saved. Evidence files are overwritten on a subsequent run; use a freshly prepared database for each run because settings version 1 is a precondition. The runner does not delete its synthetic records or perform teardown.

## Offline structural checks

These checks do **not** require a running application or database and do not run acceptance:

```sh
node --check tests/agent-isolated-e2e.mjs
node tests/agent-isolated-e2e.mjs --guard-only
node tests/agent-isolated-e2e.mjs --origin http://example.invalid --guard-only
node tests/agent-isolated-e2e.mjs --database-url postgresql://agent_test@127.0.0.1:55557/not_allowed --guard-only
```

The syntax check and valid-target guard should exit `0`. The two refusal probes should exit `1` with `REFUSED: only ... are allowed`, before dependency loading, evidence writes or network activity.

## Boundaries

- No production `.env`, user data, cloud database, OpenAI calls, WhatsApp integration, migrations or application source changes.
- Browser requests to any other origin are blocked; direct API requests use only the fixed origin and do not follow redirects. Database connections use the literal isolated URL, never inherited configuration.
- SQL is used only for isolated synthetic post setup, database identity verification, state/counter snapshots and revision-history assertions. Dashboard mutations always go through actual forms, never direct Server Action imports.
- This does not prove live OpenAI behavior, terminal Python integration, a broader application regression suite, or independent review approval. Only a completed browser run can establish runtime acceptance.

## Key learnings

- A captured **create** action is a stronger wrong-Origin probe than replaying a stale versioned edit: an accidental dispatch cannot be mistaken for a harmless CAS rejection.
- Bootstrap alone cannot prove rejected requests left drafts/history/counters unchanged; compare all three agent tables as well.
