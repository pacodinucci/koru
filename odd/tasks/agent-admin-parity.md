# Agent administration parity — stages 1–3
Objective: implement the authorized configuration/publication dashboard and Python lifecycle. Branch: feat/terminal-agent-foundation.
Delivery: local uncommitted work only (no explicit commit/publish authorization); forecast ~1200–1800 authored lines, separate server/UI and Python review surfaces. Tests: Node test runner, pytest, TypeScript, isolated functional probes.

## Specs
S1. User request: "en docs/agent-admin-parity-plan.md tenemos un plan para la seccion del dashboard. hay que empezar a implementar"
S2. Authorized plan stages, quoted verbatim:

### Etapa 1 — Configuración estructurada y publicaciones

Usar la PostgreSQL y Prisma existentes en Koru; no añadir otra base, acceso SQL desde Python ni copiar la capa Kysely/pg del otro proyecto.

- Persistir borrador, publicaciones de cinco campos, revisión vigente, autor/fecha y control de versión.
- Publicaciones inmutables; guardar borrador no cambia la publicación.
- Publicar exige borrador guardado y confirmación explícita.
- Restaurar toma una publicación anterior y crea una nueva, manteniendo historial y borrador.
- Rechazar escrituras obsoletas con validación y concurrencia en servidor.
- Mantener habilitación y selección de modelo actuales.
- Preparar migración aditiva y verificación aislada; aplicar a la base real requiere autorización correspondiente.

**Compatibilidad:** las instrucciones actuales admiten 8.000 caracteres y las pautas nuevas 2.000. No truncar ni publicar automáticamente instrucciones existentes. Preservar el comportamiento legado hasta que el administrador prepare y publique el reemplazo. Especificar la transición y probarla antes de migrar.

### Etapa 2 — Panel equivalente en Next.js

Actualizar `/dashboard/agent` con:

- Cinco campos, límites y contadores equivalentes.
- Vista previa, edición e historial.
- Distinción entre edición local, borrador guardado y publicación vigente.
- Confirmación de publicación y restauración; impedir publicar cambios locales aún no guardados.
- Historial con revisión, autor/fecha y previsualización.
- Manejo visible de conflictos de versión.
- Autorización y validación independiente en cada acción del servidor.

### Etapa 3 — Consumo real desde Python

Recorrido: dashboard → PostgreSQL de Koru → API autenticada → agente Python.

- Contrato validado para configuración publicada; nunca entregar borradores al modelo.
- Incorporar cinco campos como preferencias subordinadas, no como herramientas o permisos.
- Propuesta de sesión: fijar revisión en una nueva conversación y mantenerla durante ella; nueva conversación o `/reset` obtiene publicación actual.
- Cambio de usuario limpia contexto y publicación fijada.
- Habilitación, identidad y permisos siguen comprobándose en cada operación: fijar estilo no congela autorización.
- Mantener compatibilidad con configuración inicial sin publicación y el contrato anterior durante la transición.
- El mecanismo exacto de sesión es una propuesta de Koru para reflejar el comportamiento observado; verificar el ciclo de referencia antes de presentarlo como idéntico.


S3. Field constraints from the plan, quoted verbatim:
- "Nombre: 100 caracteres, obligatorio"
- "Presentación y función: 1.000, obligatorio"
- "Tono: 200, obligatorio"
- "Extensión de respuestas: 200, obligatorio"
- "Pautas adicionales: 2.000, opcional"

S5. Subsequent user authorization: "aplica la migracion". Apply the identity/publications migration to the project-configured database, with preflight and post-application verification; do not apply unrelated pending migrations.

S4. Boundaries from the plan, quoted verbatim:
- "No integrar WhatsApp ni sustituir ahora el login por terminal."
- "No usar instrucciones de estilo para corregir lógica de herramientas."
- "Validar panel → persistencia → API → Python y las transiciones entre esos componentes, no solamente pruebas aisladas. Las pruebas con datos deben utilizar estado aislado y las llamadas pagas requieren autorización; no confundir pruebas sintéticas con aceptación real."

Implementation contract (explicit design choices within S2): optional bootstrap property published_identity, omitted before first publication; shape { publication_id: string, revision: positive integer, fields: { name: string, presentation: string, tone: string, response_length: string, additional_guidelines: string } }. First four required nonblank; last may be empty. Limits S3; count Unicode code points consistently across JS and Python. Existing settings shape stays unchanged; legacy instructions up to8000 are retained, used until an explicit publication. Published fields become subordinate preferences replacing legacy instructions in new conversations, never permissions. First successful enabled bootstrap in a conversation pins publication or legacy instructions; reset clears pin; identity change clears pin and history before using new actor. Fresh enabled/identity/capabilities checks remain per operation. Restore retains saved draft and local editor contents. Server uses transactional global generation CAS across draft/publish/restore; confirmation and expected saved draft version required for publication.

## Tasks
- T1 [S1–S4] delegated server/UI — blocked (code implemented; decision needed on missing functional proof); reason: parallel disjoint substantial server/UI and Python units; commit: not authorized; implement schema, service, transactional repository, panel/actions, additive bootstrap, tests and admin docs.
- T2 [S1–S4] delegated Python — done (writer RED/GREEN,193/193 full suite; integration tracked in T3); same parallelism trigger; commit: not authorized; implement optional contract validation and conversation pin/reset/actor lifecycle, tests and Python README.
- T3 [S1–S4] inline integration + independent verifier — blocked (diagnostic failed before Prisma due Windows preload quoting; fix validated without invoking Prisma; user decision needed); high risk items1/2/4 (schema, authorization, CAS); validate seams, isolated DB/browser if available, review assessment and independent verification.

- T4 [S5] inline authorized migration — done; preflight exactly one pending; prisma migrate deploy job-6 exit0; read-only checksum/tables/immutable-trigger verification job-7 exit0; no commit.

## Log
L1. Original request: en docs/agent-admin-parity-plan.md tenemos un plan para la seccion del dashboard. hay que empezar a implementar
L2. Baseline HEAD 0f44862e45a0c7b94438f7f4558f39a1db8e4341; existing agent foundation largely untracked. Preserve all previous work. No real DB migrations, paid calls, commits or publishing.
L3. Read-only scout completed; no product blocker: plan already specifies five fields, restore preservation, and proposed reset lifecycle adopted for this implementation.
L4. Native mode-status probe failed after30s: unexpected pre-upgrade backup spinner, no mode result. No retry or background migration; git status/stat unchanged after failure. Native tooling availability remains unproven; do not invent review result.
L5. T1 writer launched as mxrqmqqd-2-czp7. Runtime rejected T2 parallel launch as overlapping despite Python/dashboard disjoint paths; T2 did not start. Preserve confinement and run T2 only after T1 settles; no widening surfaces or bypass. T1 remains active; integration awaits both units.
L6. T1 settled interaction_required: code implemented, focused6/6 and agent74/74 pass reported. Parent spot-read configuration service. Worker typecheck output-scope question resolved by parent --noEmit --incremental false (no cache), but that command timed out after30s, no stdout/stderr; recorded failed, not retried or migrated. No DB/browser proof yet. T2 proceeds sequentially; T1 not marked done without proof.
L7. Parent spot check: focused configuration tests passed6/6 (exit0), git diff --check exit0. PostgreSQL15 binaries available; existing .tmp-agent-e2e present, so must not reuse, overwrite or restart that cluster. UI inspected: preserves local editor on restore and disables publishing while dirty. T2 writer mxrqz8or-3-6m5c running.
L8. T2 settled completed:77 focused tests and193 full Python tests pass; RED observed76 failures. No provider calls. T2 scoped Python outcome verified by writer; cross-stack acceptance remains T3. Native assess returned unassessable (untracked files need declaration), RDD on, plan mandates independent verifier. No authority created or approval inferred. T1 remains pending TypeScript/integration proof; T3 now active.
L9. Combined-state seam check job-1 exit0 after54s: Node agent suite and Python full suite succeeded; Python193 passed,2 third-party deprecation warnings. Independent verifier mxrr86my-4-52jv still running; no polling/relaunch. TypeScript timeout remains failed proof.
L10. Independent verifier settled: no reproduced implementation blocker; S1 structurally met, S2–S4 not proven for closure. Its Node staged probe exited1 before tests (missing copied read-tools/contracts.ts); no independent GREEN. DB/concurrency, SQL whitespace (NBSP/BOM locale), browser retention and authenticated full-stack lifecycle unexecuted. Python dependency closure not staged. No repeated verifier/test launch. T1/T3 blocked pending user decision on a separately authorized functional verification effort; code is not declared complete. Parent combined suites remain actual passing evidence, not substitutes for missing acceptance.
L11. Verifier confinement incident: created /tmp/tmp.lsnVTmleZm outside project despite parent specifying project-only scratch. Reported copied source/test artifacts and cache; no secrets intentionally copied. No further access/cleanup authorized or performed; any cleanup needs explicit path-specific authorization. No repository source mutations by verifier. Native assessment remains unassessable; no review approval/authority inferred.
L12. User authorization verbatim: "si" in response to the bounded functional-verification proposal. Authorizes new disposable environment INSIDE project, no real DB or paid calls, closing TypeScript/DB/browser/full-stack proof gaps. Does not authorize outside scratch cleanup, commits, publishing or live migrations.
L13. Newly authorized TypeScript verification job-2 completed exit0 after3m14s, no stdout/stderr: ./node_modules/.bin/tsc --noEmit --incremental false. Earlier30s timeout retained as historical failed attempt; compiler proof now available. Acceptance harness worker mxrsdi3z-5-tkog still running; no polling or duplicate launch.
L14. Harness worker completed: new guarded runner, database/browser probes and Python authenticated-wire probe plus docs;5 guard tests and syntax checks passed. Parent inspected runner ownership/isolation/cleanup paths and launched job-3: node scripts/agent-parity-acceptance.mjs, total internal15min deadline. Uses only new .tmp-agent-parity-acceptance and loopback55558/3158; existing browser dependency/cache reused read-only. Actual functional results pending; no claim of acceptance yet.
L15. Job-3 exit1 after43s: Prisma migrate diff exit0 but baseline.sql absent; stdout empty, stderr only Loaded Prisma config. Failed before initdb/DB/service startup; probes and cleanup empty. Preserved .tmp-agent-parity-acceptance unchanged. One bounded harness correction task mxrsu3gb-6-s6yn launched to diagnose from source/evidence without rerunning setup or Prisma; no production defects inferred. Node74/Python193/TypeScript passing evidence unchanged.
L16. Bounded diagnosis settled blocked: no edits or Prisma/setup executions. Baseline matches five-model exclusion; sanitized environment confirmed. No evidence proves which Prisma stage exited without writing SQL. No justified correction available. No automatic retry or speculative fix. T1/T3 await user decision on a single instrumented Prisma-only diagnostic in NEW project-local scratch, without DB startup, installs or weakened isolation; alternatively retain local implementation without acceptance. No native approval inferred.
L17. User authorization verbatim: "si" to one instrumented Prisma-only diagnostic in a new project-local directory. No database startup, installs, existing environment mutation, or implicit acceptance rerun. Preparing one traced CLI invocation with preserved exact outputs and exit status.
L18. Job-4 exit1 after1s, before Prisma module load: NODE_OPTIONS removed Windows path backslashes, causing preload MODULE_NOT_FOUND. Own instrumentation defect, not original Prisma cause. Fixed by passing --require as explicit argv; node --check and harmless package.json preload probe exit0 confirmed path handling, without invoking Prisma or modifying preserved failed scratch. No retry of authorized one invocation. T1/T3 blocked; further traced Prisma execution would need explicit new-run authorization and fresh project-local directory. Original SQL absence remains unexplained.
L19. User asks manual trial then authorizes verbatim "aplica la migracion". T4 added for actual project-configured database migration. Read-only preflight job-5 started using pg with bounded connection/statement timeouts, reads history/pending list and target table existence. No credentials printed. No mutation before confirmed preflight; earlier isolated acceptance failures remain separate.
L20. Authorized migration applied via job-6 exit0. Postcheck job-7 exit0 verified finished history and exact SHA256, AgentIdentityState/AgentIdentityPublication existence, enabled immutable publication trigger; zero identity state/publication rows, one settings row. No auto publication or provider calls. T4 done. Manual browser trial now possible; previous isolated/full-stack acceptance blockers remain distinct and unresolved.
