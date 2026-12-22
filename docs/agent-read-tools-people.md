# People read tools

`createPeopleHandlers(prisma)` in `src/modules/agent/read-tools/people.ts` exports three handlers for the initial eleven-tool rollout (ODD S1–S3). It accepts an injected, typed subset of the Prisma student/group read delegates. It never imports the live database client.

## Tool contracts

All three tools require trusted `students.view` before business database access. The shared closed validator rejects unknown fields, nulls and invalid bounds with `400 Solicitud inválida`; missing permission yields `403 Acceso denegado`. Authentication, the existing admin entry gate, agent-enabled setting and response `source` metadata remain gateway responsibilities. These adapters return `ReadResult` without `source`.

| Tool | Arguments | Safe data |
| --- | --- | --- |
| `search_students` | At least one of `query` or `group_id`; optional `page`, `page_size` | Array of `{id, first_name, last_name, status, group:{id,name}}` |
| `get_student_overview` | Required `student_id` | Student DTO above plus nullable `family_id`, or `not_found` with `data:null` |
| `list_groups` | Optional `query`, `page`, `page_size` | Array of `{id,name,age_range}` |

Queries are trimmed, case-insensitive name substrings (student first name OR last name). An optional group filter is ANDed with both name matching and viewer visibility. A group-only search omits `query` and lists the group's visible students without a name filter. Empty, null or missing filters are rejected; at least one valid `query` or `group_id` is required. For “haz una lista de los alumnos de grupo esporas”, resolve `list_groups({query:"esporas"})` to a unique ID, then use `search_students({group_id:"<resolved-id>"})`. The CLI sends the verified roster and pagination to the configured model for a styled final reply, rather than treating multiple students as ambiguous name matches. These bounded student projections are disclosed to OpenAI for this turn and excluded from subsequent history and drafts. Search returns every matching item within the requested page, never a guessed first student. Student ordering is last name, first name, id; groups use name, id. Defaults: page 1, page size 10; bounds: page 1–1000, page size 1–10. IDs are 1–128 characters and queries 1–100 characters, using the shared validator's exact normalization.

Lists return `ok` for a nonempty page, `no_matches` for an empty page, and pagination `{page,page_size,total,has_more}`. Total is a database count with the identical visibility/search filter, not the page length. An out-of-range page is empty but still carries the filtered total. List/count reads are not a transaction snapshot, so concurrent application changes can affect their consistency.

## Visibility and privacy

The adapter directly reuses `studentWhereForViewer` and `studentGroupWhereForViewer`, not a parallel approximation:

- Teacher and admin-teacher student reads require active students, an active group and an active teacher responsibility linked to the actor.
- Group lists require active groups; teacher-scoped actors see only groups for their active responsibility.
- Existing administration access remains unchanged (including inactive students); PARENT retains the policy's empty scope even if accidentally granted `students.view`.
- Unknown actor roles fail closed. Actor identity and permissions are never accepted as tool arguments.
- An inaccessible student and an absent student have identical `not_found` responses.

Overview selects only the relationship identifier already permitted by the student policy. `family_id` is a navigation link, not permission to read a family. No family contacts are returned, even when `families.view` is present; a separate family tool enforces family access. Medical profiles, questionnaires, responsibles, guardians, reports, documents, notes, birth dates and financial information are neither selected nor serialized. DTOs are explicitly built rather than spreading database rows. No money/date conversion is needed for these projections.

Only `findMany`, `findFirst` and `count` are used. No synchronization, materialization, mutation, network, model or messaging helpers run.

## Offline verification

Run from the repository root:

```sh
node --test tests/agent-read-people.test.mjs
node --test tests/integration/students-list.test.mjs
```

The focused runner transpiles only local TypeScript modules in memory using the existing TypeScript dependency; no scratch files or dependency installation are needed. It also executes the four existing `tests/domain/student-read-scope.test.ts` regressions with extensionless imports resolved in memory. Injected delegates reject every unsupported operation, check exact bounded projections and compare stored fixture data and mutation counters after both accepted and rejected requests. Checks cover closed validation, pre-database denial, combined filters, ambiguity, stable ordering, scoped totals, empty results, overview redaction, indistinguishable not-found outcomes and active responsibility restrictions.

RED was observed before the adapter existed: six adapter tests failed for missing factory/module while the four existing scope regressions passed. GREEN: all ten focused tests passed. The existing students-list regression is run separately. Full application typecheck, live-database behavior, gateway assembly and manual agent runtime proof are outside this adapter-only check.

### Key learnings

The broad existing student-record repository includes sensitive relations, so it must not be reused as the agent DTO source. The existing scope helpers are safe to reuse directly: they are pure and carry the active-responsibility and PARENT-denial rules. In-memory test modules need a shared JavaScript realm for the existing strict deep-equality assertions; separate VM contexts otherwise introduce prototype-only failures unrelated to policy behavior.
