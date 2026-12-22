# Agent calendar reads

The initial eleven-tool bundle includes two calendar tools. Both require the trusted actor's `calendar.view` permission; `calendar.manage` alone does not grant access. They reuse `getCalendarReadWhere(actor)` without widening publication, audience, recipient or area restrictions. The gateway retains its existing admin-role entry gate and adds the result's `source` header.

## Tools

| Tool | Closed arguments | Result |
| --- | --- | --- |
| `search_calendar_events` | `start`, `end`; optional `page`, `page_size` | Safe events and full scoped count; `no_matches` with `[]` when the page is empty |
| `get_calendar_event` | `event_id` | One safe event; absent and inaccessible both return `{status: 'not_found', data: null}` |

Dates must be valid `YYYY-MM-DD` calendar dates, interpreted at UTC midnight. The exclusive end must follow the start by at most 93 days. Searches use `startsAt < end AND endsAt >= start`, including events ending exactly at the start boundary. Pages default to 1 and 10 items; page is limited to 1000 and page size to 10. Ordering is ascending start instant, then ID. Item and count queries use the identical actor/range filter. `has_more` is calculated from the full scoped count, not the returned page.

Validation rejects unknown keys, null values, malformed dates, empty IDs and unsupported ranges before business queries. IDs are trimmed and limited to 128 characters. Permission failure throws `403 Acceso denegado`; invalid arguments throw `400 Solicitud inválida`. No actor identity or permission argument is accepted.

## Safe event DTO

Both tools return only:

- `id`, `title` (at most 300 characters).
- `starts_at`, `ends_at`: UTC ISO-8601 strings, including milliseconds.
- `location`: nullable, at most 500 characters.
- `all_day`: boolean.
- `status`: source status; existing read policy only exposes published events.

Description is deliberately omitted. Queries select no creator information, private notes, recipient lists, attendance, email, external integration IDs, registration or invitation metadata. Explicit DTO construction prevents accidental raw-row exposure. These tools return no money fields and never infer timezone, currency or registration state.

## Read-only boundary and limitations

`createCalendarHandlers(prisma)` accepts only the event delegate's `findMany`, `findFirst`, and `count` operations. The unchanged application policy helper separately reads actor area grants through the application's Prisma singleton. Tests route that singleton to the same read-only fixture, executing the real policy and its audience helpers; production dependency injection of event queries does **not** replace the policy's singleton dependency.

There are no Google/Basecamp calls, read fallbacks, synchronization, materialization, writes or write-on-read helpers. The mock rejects unexpected delegate operations and verifies zero mutations and unchanged stored fixture data after successful and rejected calls. No real database is used.

Item and count reads are not a transaction snapshot: concurrent authorized event changes can affect their consistency. Errors propagate to the parent-owned gateway for safe unavailable handling. Live database/runtime integration and integrated typechecking are outside this scoped verification.

## Focused verification

```sh
node --test tests/agent-read-calendar.test.mjs
node --test tests/integration/calendar-area-policy-equivalence.test.mjs tests/integration/calendar-area-boundaries.test.mjs
```

The adapter tests cover strict validation, denial before any DB call, exact projection/DTO omissions, UTC/range boundaries, paging/counts, actual audience and area policies, indistinguishable misses, and immutable fixtures. The existing policy tests preserve legacy and institutional access semantics, including the exhaustive policy comparison.
