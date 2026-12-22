# Koru terminal agent

A Python 3.12 terminal foundation with the initial eleven read-only consultations from S1–S3 of `odd/tasks/agent-read-tools.md` (exact contracts: Log L5–L8). Public published posts and approved knowledge remain available. Business tools are enabled only when advertised by the authenticated backend. There is **no Python database connection**, WhatsApp integration, business write tool, or automatic knowledge publication. Runtime acceptance against a deployed backend remains **unverified**.

## Start offline

Requires Python **3.12.10** and uv **0.8.18**. From the repository root:

```sh
uv sync --project agent-python --locked
uv run --project agent-python python -m koru_agent --help
uv run --project agent-python python -m koru_agent
```

Dependencies resolve into `agent-python/.venv`; `uv.lock` pins the complete dependency graph. No root Node dependencies change. On a machine without installed dependencies, uv setup may need network access. Once installed, the CLI's help and default synthetic demo need no network, credentials, or model initialization. `koru-agent` is also an installed console entry point.

The demo deterministically returns `Demo sintética: <input>`. It does not simulate successful platform operations. Terminal UI and errors are Spanish. With piped input there are no prompts or banners on stdout:

```sh
printf 'hola\n/reset\n/exit\n' | uv run --project agent-python python -m koru_agent
```

Commands: `/reset` clears in-memory context, its actor binding and pinned admin preferences; the next successful enabled bootstrap obtains current preferences; `/exit` and EOF exit successfully; Ctrl+C exits with code 130. Empty lines are ignored. Unknown slash commands are rejected, not forwarded to a model. `/borrador` is available only in platform mode and displays unapproved suggestions; it never saves or publishes anything.

## Explicit platform + OpenAI mode

The platform must implement the foundation wire contract and, for expanded business tools, **Log L5–L8 of `odd/tasks/agent-read-tools.md`**. Initially the actual authenticated account must be an administrator with a non-disabled access role. Development impersonation must not authorize these endpoints. The platform performs these checks on **every** runtime request; Python trusts that server boundary rather than inferring roles from actor names.

```sh
uv run --project agent-python python -m koru_agent --mode platform --origin https://your-koru-host.example
```

Platform mode automatically reads `agent-python/.env` next to this package's `pyproject.toml`, regardless of the current working directory. Only `KORU_EMAIL`, `KORU_PASSWORD`, and `OPENAI_API_KEY` are used; existing process environment variables take precedence (including explicitly empty values). The parent Next.js `.env` is never loaded. Values are not interpolated or exported into the process environment. For an installed wheel, this path is relative to the installed package location rather than the source checkout; use process environment variables there.

```dotenv
KORU_EMAIL=admin@example.test
KORU_PASSWORD="your-password"
OPENAI_API_KEY=your-openai-key
```

Keep this file private and untracked (the repository ignores `.env*`). Demo and help do not load it. If a credential is missing, interactive startup asks for admin email, password with `getpass`, and OpenAI key with `getpass`; piped input instead fails with a sanitized missing-credentials error. **There are no CLI secret flags**. Do not place secrets in shell commands/history. `--origin` must be an origin without credentials, query, fragment, or application path. HTTP is allowed only for loopback development origins. HTTPS uses default certificate validation.

Startup first logs in via Better Auth, then fetches bootstrap to verify the actual session before constructing the model provider. Bootstrap refreshes again before every question and `/borrador`. A disabled configuration, denial, malformed contract, or unsupported model fails closed; no model or embedding request is sent for that turn. `gpt-4.1-mini`, `gpt-4.1`, and `gpt-6-luna` are accepted, matching the backend allowlist and dashboard model selector. The default remains `gpt-4.1-mini`. Platform startup errors exit 2; individual turn errors are sanitized on stderr and never append the failed turn. Initial login and bootstrap each allow up to 30 seconds for local compilation or database wake-up; after bootstrap the HTTP client returns to its 10-second per-operation timeout. Startup surfaces fixed sanitized transport errors rather than response bodies or credentials, with the bounded diagnostic suffix described below. No automatic retry occurs.

Las consultas de varios pasos ya no comparten un límite fijo de 30 segundos. El presupuesto total es de **120 segundos por defecto**, sin cambiar tu comando. Para un entorno más lento podés elegir hasta 300 segundos:

```sh
uv run --project agent-python python -m koru_agent --mode platform --origin http://localhost:3000 --turn-timeout 180
```

Cada decisión de OpenAI puede esperar hasta 30 segundos, limitada por el tiempo restante del turno. Se mantienen los límites de cantidad de llamadas, las verificaciones de permisos y la ausencia de reintentos. No es una espera ilimitada ni garantiza una respuesta si el proveedor o la plataforma no están disponibles. El login inicial y las peticiones HTTP de plataforma conservan sus límites anteriores.

Conversation context is bound to the verified `actor.id`, not its display name. A changed actor clears the previous history **before retrieval, embeddings, model calls, or draft extraction**, even when the new actor is disabled or its subsequent turn fails. A draft request after an actor change therefore returns no drafts and makes no extraction call. Same-actor turns and extraction preserve existing history; bootstrap denial sends nothing and retains the previously bound context, which can be reused only after a successful same-actor verification. `/reset` clears both history and binding. Actor IDs are used locally only, never added to model messages.

This mode makes **paid OpenAI calls** and sends the user's input, bounded recent public context, selected approved sources, public tool results, admin instructions, and validated, bounded business tool results (including student/family records, account summaries and payments) to `https://api.openai.com/v1`. All conversational replies are authored by the configured model with the pinned identity/style. Business results, source/query time and pagination are sent to OpenAI within the current turn; they are no longer rendered locally. This is an external disclosure of the backend-authorized projections, not just lookup labels. Secrets and fields outside those projections must not be included by the backend. Business turns are excluded from history and draft extraction; this does not redact private information typed directly into questions. The authentication password, cookie jar, actor object and API keys are never included in model messages. Users must not type secrets or personal records: arbitrary user-provided text is not automatically redacted. Automated tests use synthetic credentials and no live platform/model calls. Authorized startup troubleshooting has used real platform login/bootstrap without sending model or embedding requests.

## Model selection\n\nChoose `gpt-6-luna` in **Configuración general → Modelo** and save the configuration. The terminal reads the selected model from the next successful bootstrap; it does not require a model command-line flag. Existing `gpt-4.1-mini` and `gpt-4.1` settings remain supported and are not changed automatically.\n\nFor [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna), the Chat Completions adapter sets `reasoning_effort="none"` as required for function calling and omits `temperature`. The legacy models retain `temperature=0`. Structured decisions, the 2,400-token completion cap, request budgets, zero retries and fixed OpenAI origin are preserved. The same model-aware adapter serves explicit draft extraction. Model availability depends on the OpenAI project/key; displaying the option does not guarantee account access. Tests inspect actual SDK requests against synthetic responses, not paid API calls.\n\n## Diagnóstico automático de errores

No requiere una opción adicional. Los errores conocidos conservan un mensaje fijo y añaden etapa/categoría; los errores HTTP de plataforma también incluyen el UUID generado para esa solicitud:

```text
Error: La plataforma no respondió dentro del tiempo límite. [etapa=login; categoría=timeout; request_id=12345678-1234-4234-8234-123456789abc]
Error: No se pudo validar la respuesta de la plataforma. [etapa=bootstrap; categoría=http_status; estado=403; request_id=12345678-1234-4234-8234-123456789abc]
Error: OpenAI no respondió dentro del tiempo límite. [etapa=openai; categoría=timeout]
```

- Etapas: `login`, `bootstrap`, `tool`, `openai` y `turn` (presupuesto total agotado).
- Plataforma: `timeout`, `http_status` (con estado numérico), `network`, `invalid_response` (JSON/DTO inválido) o `invalid_arguments` (rechazo local sin solicitud).
- OpenAI: `timeout`, `provider` (fallo de API/conexión) o `unusable_decision` (salida no utilizable). No se muestran mensajes del proveedor. Los errores inesperados mantienen el mensaje genérico saneado.

Cada solicitud HTTP envía un `X-Request-ID` UUID nuevo, incluso durante login. El diagnóstico usa ese ID local, nunca una cabecera arbitraria recibida; permite correlacionarlo con la medición del backend cuando esté disponible. Los rechazos locales no tienen ID de solicitud. No se imprimen URLs, consultas, nombres arbitrarios de herramientas, cuerpos, cookies, credenciales ni detalles de excepciones. No se guardan registros ni métricas locales; el sufijo no incluye duración. No hay reintentos, nuevas comprobaciones de disponibilidad ni aumentos de tiempos. Un turno fallido no se añade al historial ni a los borradores.

## Retrieval and drafts

By default retrieval is local case-insensitive word matching against bounded approved documents. Startup explicitly discloses that semantic retrieval is disabled. To explicitly allow embedding sends:

```sh
uv run --project agent-python python -m koru_agent --mode platform --origin https://your-koru-host.example --semantic
```

This selects `text-embedding-3-small`. On each question, **after successful bootstrap**, at most 12,000 characters of approved title/content plus the question are embedded in one bounded request. There is no startup indexing, background external send, persisted vector index, or cross-session cache. Up to three matches enter context. Keyword matches still contribute in semantic mode. No semantic-quality claim is made beyond this small ephemeral cosine-ranking implementation.

`/borrador` explicitly invokes the real LangMem `create_memory_manager` extraction API over the current bounded conversation with the refreshed configured model. It allows inserts into the **returned draft list only**, disables update/delete extraction, sets one extraction step and one attempt, and returns at most three typed drafts. Nothing is written to any store. Suggestions are untrusted and require separate human review/authoring in the platform admin dashboard. The Python package has **no publication endpoint or tool**. Empty context produces no call. `/reset` also removes context available for extraction.

## Exact platform wire contract

Cookies stay in a private `urllib` `CookieJar` in process memory. The client never writes a jar to disk, uses inherited HTTP proxies, or follows redirects (including same-origin redirects). Requests use `Origin` and `Cache-Control: no-store`; POST bodies use JSON. Runtime responses must be `application/json` and successful status 200; no error bodies are displayed.

| Request | JSON contract |
| --- | --- |
| `POST /api/auth/sign-in/email` | `{ "email": "...", "password": "..." }`; Better Auth response is discarded, cookies retained |
| `GET /api/agent/bootstrap` | `{ "actor": {"id":"...","name":"..."}, "settings":{"enabled":true,"model":"gpt-4.1-mini","instructions":"...","version":1}, "knowledge":[{"id":"...","revision":1,"title":"...","content":"..."}] }` |
| `POST /api/agent/tools` | `{ "name":"search_public_posts", "arguments":{"query":"...","limit":1} }` → `{ "status":"ok", "items":[{"id":"...","title":"...","slug":"...","excerpt":"..."}] }` |

Settings version `0` is valid for the platform's initial, unconfigured state. The agent remains disabled in that state and startup reports the disabled-agent error without constructing a provider; saved configurations use positive versions.

All runtime models are strict, extra fields are rejected, booleans do not count as integers, and duplicate JSON keys/non-finite numbers are rejected. All errors fail closed. No role, approval-state, session token, or arbitrary tool names enter the runtime schema. Server errors follow `{ "error": "..." }` but are never echoed.

### Optional published identity

Bootstrap may include `published_identity` with exactly this shape (no draft or history):

```json
{"publication_id":"publication-id","revision":1,"fields":{"name":"Koru","presentation":"Asistente escolar","tone":"Cálido","response_length":"Breve","additional_guidelines":""}}
```

`publication_id` is a nonblank string of at most 128 characters; `revision` is a strict positive integer below 2147483647. All five fields are required strings: `name` ≤100, `presentation` ≤1000, `tone` ≤200, `response_length` ≤200, `additional_guidelines` ≤2000 Unicode code points. The first four must be nonblank (matching JavaScript trim); the last may be empty. Unknown fields, coercion, invalid lengths and explicit null fail closed, even when the conversation already has pinned preferences. Omit the property before the first publication. The existing settings shape remains unchanged, including legacy `instructions` up to 8000 characters, without truncation or automatic publication.

The first successful enabled bootstrap **inside an Agent conversation** (question or `/borrador`) pins a snapshot of the five published fields, or legacy instructions if publication is absent. The CLI's earlier startup health/authorization probe does not start a conversation. Later publication, restoration or legacy edits do not change that conversation's preferences. `/reset`, a new Agent instance, or a verified actor change clears the pin; the next enabled bootstrap chooses current publication or legacy preferences. This is Koru's proposed session lifecycle, not a claim of identical behavior to another agent. A disabled bootstrap cannot establish a pin. Actor changes clear both history and pin even if the new actor is disabled; authorization denial without a verified actor preserves context but sends nothing.

Only style is pinned: model selection, enabled state, identity, approved knowledge and capability advertisement are refreshed as before on each operation; tool dispatch and subsequent model sends recheck authority. Published fields replace legacy instructions in the separate **subordinate admin preferences** message; fixed controls remain first. They cannot grant tools, permissions, write access or publication rights. Publication IDs and revisions are not sent to the model. Python never accesses the database or consumes unpublished dashboard drafts. Mock contract/lifecycle tests are not acceptance evidence for the dashboard → PostgreSQL → authenticated API → Python deployment seam.

### Optional business capabilities

Bootstrap may additionally include `capabilities: string[]` containing only the eleven names below plus `search_public_posts` (at most 12, no duplicates, unknown names, coercion or explicit null). Omission means the legacy single public-search capability and budgets. An empty list advertises no tools. The backend derives advertisement from actual permissions, rechecks enabled state and actor permissions on every tool request, and retains the administrator gate. **Client advertisement never grants authority.** Python refreshes bootstrap before each dispatch and subsequent model send; actor changes clear local history and abort the in-flight turn. Capabilities changing mid-turn also abort.

The provider instructions include argument schemas for **only** advertised names. All business tools use the same fixed `POST /api/agent/tools` path and `{name,arguments}` envelope, never model-supplied URLs. Optional arguments must be omitted rather than null. IDs are strings of 1–128 characters; queries trim whitespace and require 1–100 characters. Pagination defaults to `page:1,page_size:10`, with `page` 1–1000 and `page_size` 1–10.

| Tool | Closed arguments | Proposed backend permission / projection |
| --- | --- | --- |
| `search_students` | At least one of `query` or `group_id`; `page?, page_size?` | `students.view`; visible student candidates; group-only rosters returned to the model for styled replies |
| `get_student_overview` | `student_id` | `students.view`; safe student overview |
| `search_families` | `query, page?, page_size?` | `families.view`; visible family candidates |
| `get_family_overview` | `family_id` | `families.view`; safe family overview |
| `list_groups` | `query?, page?, page_size?` | `students.view`; visible groups |
| `search_calendar_events` | `start, end, page?, page_size?` | `calendar.view` plus existing row visibility |
| `get_calendar_event` | `event_id` | Same calendar policy; safe event detail |
| `get_family_account_summary` | `family_id` | `families.view`; backend-calculated current summary |
| `list_family_account_entries` | `family_id, page?, page_size?` | `families.view`; bounded account movements |
| `list_family_payments` | `family_id, page?, page_size?` | `families.view`; bounded payment detail, no execution |
| `get_domain_catalog` | `catalog` | Requested module's read permission; current enum catalog |

`start` and `end` are real calendar dates in exact `YYYY-MM-DD` format, end exclusive, range 1–93 days. Catalog values are exactly `student_statuses`, `account_entry_types`, `payment_methods`, `calendar_event_statuses`. No historical `as_of`, arbitrary SQL, identity, mutation permissions or medical/psychopedagogy fields are accepted.

Business responses are `{status,data,source,pagination?}`. Status is exactly `ok`, `no_matches`, `not_found`, `unavailable` or `needs_clarification`; `data` is a bounded JSON object, array or null. `source` is required and protected: `{system:"koru",queried_at:<ISO8601 timestamp with timezone>}`. Optional pagination is `{page,page_size,total,has_more}` with strict integers and boolean. Public-post responses remain **unchanged** and do not gain source.

Domain DTO fields have not been independently frozen in Python: the client validates bounded JSON trees rather than guessing required domain fields. Limits: depth 6, 1,000 nodes, arrays/objects 100 entries, keys 80 characters, strings 2,000 characters and serialized data 7,000 characters. JSON floats are rejected; money fields use finite signed decimal text (up to 30 integer and 10 fractional digits), preserving trailing zeros without arithmetic. Integers are bounded to the JSON safe range. Monetary metadata (dates, currency, counts, status) is not mistaken for an amount. Currency/unit and dates are displayed only as supplied, never inferred. The backend must project safe fields and calculate full totals with the same visibility filters; Python does not calculate balances or infer zero from missing data. These generic bounds can intentionally reject a future valid backend projection until compatibility is reviewed.

**Sensitive results:** student/family, account and payment data are private even though read-only. Validated, bounded backend projections are sent to the configured OpenAI model to author the final reply using the pinned identity/style. The system prompt requires exact supplied names, monetary values, currencies and dates, source/query time, honest pagination and no invented data or balance calculations. These are model instructions, not a deterministic guarantee of factual fidelity. Offline tests establish routing and supplied context, not live-model quality or prompt-injection resistance.

Multiple people/event candidates or incomplete candidate pages require clarification rather than a silent first-match selection; group listings and group-only student rosters are lists, not ambiguous person searches. Those final replies also come from the model. A unique lookup can continue to another advertised business read tool. Details, rosters, unrecognized lookup shapes and ambiguous lookups close dispatch and require an answer or clarification. After a private result, public-search relays are rejected. Tool results and private replies remain only in the current graph invocation: they never enter later turns, conversation history or draft extraction. Authorization is refreshed before each subsequent model send; disablement, actor changes and capability changes abort before sending more data.

An unavailable tool is reported back to the model for a styled explanation without dispatch. The last available model call is reserved for an answer or clarification. A final-stage tool request, timeout, authorization failure or unusable model response fails closed with a sanitized diagnostic; no local JSON answer replaces it. Runtime errors and CLI control commands are diagnostics, not model-authored conversation.

## Limits and trust boundary

- Explicit LangGraph: bounded `model → tool → model` loop with `finish`, or `model → finish`; every tool result returns to the model before finish; no business result bypasses model authoring. No durable checkpointer, store, transcript history, metrics, or publication node.
- Legacy bootstrap: at most **2 response-model calls + 1 public-search call per turn**. Explicit capability bootstrap: at most **4 response-model calls + 3 tool calls**, within the same turn deadline; a detail reply uses two model calls and one tool call; group resolution plus roster uses three model calls and two tools;  semantic mode adds at most 1 embedding call. `/borrador` is a separate explicit operation with at most 1 model call. Retries are zero, including LangMem repair attempts.
- Question: 4,000 characters before whitespace normalization; answer: 8,000 characters; model output: 2,400 tokens. History: 6 turn pairs and 12,000 characters, evicting whole pairs. Outgoing model message content: at most 64,000 characters. Bootstrap: 50 knowledge documents, each content at most 4,000 characters; retrieval selects from a 12,000-character subset. Tool query: 1–200 characters; limit: 1–10; result: at most 10 bounded items. HTTP body: 256 KiB.
- Runtime turn deadline: **120 seconds by default**, configurable with `--turn-timeout SEGUNDOS` (integer 30–300) or `Agent(..., turn_timeout=120)`. This is the total budget for bootstrap, authorization refreshes, retrieval, model decisions, tools and rendering, not a separate budget per step. Response-model calls receive at most **30 seconds**, capped by the remaining turn time; platform HTTP operations retain their 10-second limit. Embeddings and draft extraction retain their separate 10-second request limits. Initial login/bootstrap each use a separate 30-second startup timeout. Network reads also check a monotonic deadline between bounded chunks. These are **cooperative**, not OS process-kill deadlines: an already blocking socket/library call can finish after the turn budget (up to its finite timeout); late results are rejected. Graph recursion is also bounded.
- Group listings, pagination, rosters and ambiguous lookups all return to the model with verified data and the same configured style. Final-stage calls cannot dispatch tools; the total model/tool budgets are unchanged.
- Fixed controls are separate from subordinate admin instructions. Sources, public tool output and previous conversation are labeled untrusted data. Tool dispatch uses a closed registry filtered by advertised capabilities; missing capabilities produce an explicit unavailable response and ambiguous questions can return a clarification. Prompt-injection resistance is not guaranteed by model instructions, but neither model nor admin instructions can create a dispatch capability or publication path.
- Inherited `LANGCHAIN_*`, `LANGSMITH_*`, and `OTEL_*` tracing configuration is removed; tracing flags are disabled, and graph/extraction execute under a disabled tracing context. OpenAI and platform clients ignore inherited proxy settings, and OpenAI's origin is fixed rather than taken from `OPENAI_BASE_URL`. This is application-level protection, not isolation from an externally instrumented Python interpreter.
- No transcript/credential file is created. Memory is lost on process exit; reset clears references but is not cryptographic memory erasure. Terminal output itself can be captured by the caller, terminal scrollback, or shell redirection. Model-driven terminal control characters are removed.

## Tests and limitations

```sh
cd agent-python
uv run pytest
uv run python -m koru_agent --help
```

Tests use subprocess CLI boundaries, strict core models, a deterministic model, fake embeddings, the actual LangMem manager with a fake LangChain chat model, and isolated loopback HTTP servers. They never require a live platform or OpenAI. No automatic dependency install retry or live credential test is performed. Third-party LangGraph/Trustcall deprecation warnings may appear with the locked versions.

**Risk / acceptance still pending:** production authentication, proposed module permissions and row-level enforcement, sensitive DTO projections, exact deployed payload compatibility, multi-step runtime acceptance, provider availability, semantic usefulness, and prompt-injection behavior still require integration/security validation by the parent controller. Offline tests do not prove actual backend permissions, source accuracy or model quality. There is deliberately no live-model quality evidence, WhatsApp adapter, persistence, business write operation, or automatic knowledge publication in this package.
