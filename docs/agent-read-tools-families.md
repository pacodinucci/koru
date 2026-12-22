# Read-only family tools

`createFamilyHandlers(prisma)` implements the five family tools in the initial eleven-tool scope (ODD S1–S3). All require trusted `families.view`; `families.payments` alone is insufficient. The gateway retains authentication, the existing admin-only entry gate and source metadata. These adapters never return `source` themselves.

## Tools and safe results

| Tool | Closed arguments | Returned data |
| --- | --- | --- |
| `search_families` | `query`, optional `page`, `page_size` | Family `id`, `name`, `status`, `kind`; no account data or contact details |
| `get_family_overview` | `family_id` | Same identifiers, linked student `id`, `first_name`, `last_name`, `status`; linked family-user contacts as `guardians` (`id`, `name`, `email`) |
| `get_family_account_summary` | `family_id` | `family_id`, exact current `balance`, `currency`, `pending_charge_count`, `unallocated_credit_count`, `projected_charge_count` |
| `list_family_account_entries` | `family_id`, optional `page`, `page_size` | Entry `id`, `type`, `amount`, `currency`, `description`, normalized `occurred_at` |
| `list_family_payments` | `family_id`, optional `page`, `page_size` | Payment `id`, `amount`, `currency`, source `method`, source `status`, `paid_at` |

Money is always two-decimal text using the existing cents policy. The schema has no ledger/payment currency: `currency: null` means unknown, not an inferred currency. Dates are ISO timestamps. Payment dates remain their actual stored timestamps; generated-charge dates use `chargeImputationDate`, including historical installments.

No credentials, user roles, medical records, receipt/attachment URLs, deliveries, addresses, internal notes or mutation helpers are selected or returned. Family-user contact records follow the existing administrative family membership repository rather than inferring guardian relationships.

## Visibility, validation and paging

- Every handler checks `families.view` and independently calls the shared closed argument validator before any business query. Permission denial throws `403 Acceso denegado`; invalid arguments throw `400 Solicitud inválida`.
- Existing administrative family reads have no additional family-row restrictions. The adapter uses that same scope, not a caller-provided identity or family restriction. A missing/inaccessible family yields the same `{status: 'not_found', data: null}`; financial pages do not read a ledger without a visible family.
- Empty search/pages return `no_matches` with an empty array and pagination. A known empty, complete ledger may return `0.00`; a missing/incomplete ledger never becomes zero.
- Pagination defaults to page 1, size 10. Size is 1–10, page is 1–1000. Counts use exactly the same family/search filter as their items.
- Searches sort by name ascending, ID ascending. Entry pages sort by **stored** `occurredAt` descending, ID ascending; their returned `occurred_at` may differ because the existing policy corrects historical generated-charge imputation dates. Payment pages sort by `paidAt` descending, ID ascending. Paging is over persisted entries, not virtual projected charges.

## Complete financial calculations without writes

The summary invokes the existing pure `buildFamilyFinancialSummary` at trusted server `new Date()`. No historical `as_of` argument is accepted. This retains allocation-to-future-charge treatment, registered/voided payment semantics, reversals, waivers, missed accruals, installment cent splitting, effective/cancelled periods and current student ownership. It neither materializes projected charges nor synchronizes the ledger.

The helper requires complete ledger/schedule/allocation inputs, so an amount-only database sum would not preserve its semantics. The bounded projection fetches one sentinel above each limit and returns `{status: 'unavailable', data: null}` rather than a partial result when any limit is exceeded:

| Input | Maximum accepted |
| --- | ---: |
| Ledger entries | 1,000 |
| Schedules | 100 |
| Credit allocations per entry | 1,000 |
| Emitted installment numbers per schedule | 1,000 |
| Sum of all schedule installment counts | 1,000 |
| Students or family-user contacts in overview | 100 each |

Summary outputs are scalar totals/counts, never the loaded ledger or an unbounded pending-charge list. Overview likewise fails closed rather than silently truncating people.

## Verification and limitations

```sh
node --test tests/agent-read-families.test.mjs
node --test tests/integration/family-charge-projections.test.mjs tests/integration/family-charge-read-model.test.mjs
```

The focused adapter tests exercise the exported handler interface with dependency-injected read-only projection mocks. Every unexpected delegate method rejects as a mutation; success, rejection, no-match and limit cases verify unchanged stored fixtures and receipt/mutation counters. Fixed-time financial regression covers future allocations, reversals, waivers, cent rounding and student ownership alongside historical date correction and missed accruals.

These are deterministic application-boundary tests, not live database/HTTP/model proof. List/count queries are separate and do not promise a point-in-time snapshot under concurrent writes. Nested summary projections are bounded, but the worst-case allocation input can still be substantial. No global typecheck was run during peer edits. The DB-mutating `tests/integration/family-financial.test.mjs` is intentionally not run: this unit authorizes neither database access nor mutation. Parent integration owns HTTP serialization, admin gate and gateway source verification.
