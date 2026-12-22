// Closed, dependency-free contracts shared by the HTTP gateway and domain adapters.
export const READ_TOOL_NAMES = [
  'search_students', 'get_student_overview', 'search_families', 'get_family_overview',
  'list_groups', 'search_calendar_events', 'get_calendar_event',
  'get_family_account_summary', 'list_family_account_entries', 'list_family_payments',
  'get_domain_catalog',
] as const;
export type ReadToolName = typeof READ_TOOL_NAMES[number];
export type ReadActor = { id: string; name: string; role: string; familyId: string | null; permissionKeys: readonly string[] };
export type ReadResult = {
  status: 'ok' | 'no_matches' | 'not_found' | 'unavailable' | 'needs_clarification';
  data: object | unknown[] | null;
  pagination?: { page: number; page_size: number; total: number; has_more: boolean };
};
export type ReadHandler = (args: Record<string, unknown>, actor: ReadActor) => Promise<ReadResult>;
export class ReadToolError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
function invalid(): never { throw new ReadToolError(400, 'Solicitud inválida'); }
export function hasReadPermission(actor: ReadActor, permission: string): void {
  if (!actor.permissionKeys.includes(permission)) throw new ReadToolError(403, 'Acceso denegado');
}
export function isReadToolName(name: string): name is ReadToolName {
  return (READ_TOOL_NAMES as readonly string[]).includes(name);
}
export function readToolPermission(name: ReadToolName, args: Record<string, unknown>): string {
  if (name === 'get_domain_catalog') {
    if (args.catalog === 'calendar_event_statuses') return 'calendar.view';
    if (args.catalog === 'student_statuses') return 'students.view';
    return 'families.view';
  }
  if (['search_students', 'get_student_overview', 'list_groups'].includes(name)) return 'students.view';
  if (['search_calendar_events', 'get_calendar_event'].includes(name)) return 'calendar.view';
  return 'families.view';
}
function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
export function validateReadArguments(name: string, value: unknown): Record<string, unknown> {
  if (!isReadToolName(name) || !value || typeof value !== 'object' || Array.isArray(value)) invalid();
  const input = value as Record<string, unknown>;
  let required: string[] = [];
  let optional: string[] = [];
  const paginated = ['search_students', 'search_families', 'list_groups', 'search_calendar_events', 'list_family_account_entries', 'list_family_payments'].includes(name);
  switch (name) {
    case 'search_students': optional = ['query', 'group_id']; break;
    case 'search_families': required = ['query']; break;
    case 'get_student_overview': required = ['student_id']; break;
    case 'get_family_overview': case 'get_family_account_summary': case 'list_family_account_entries': case 'list_family_payments': required = ['family_id']; break;
    case 'list_groups': optional = ['query']; break;
    case 'search_calendar_events': required = ['start', 'end']; break;
    case 'get_calendar_event': required = ['event_id']; break;
    case 'get_domain_catalog': required = ['catalog']; break;
  }
  if (paginated) optional.push('page', 'page_size');
  if (!required.every(key => Object.hasOwn(input, key)) || Object.keys(input).some(key => !required.includes(key) && !optional.includes(key))) invalid();
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (key === 'page' || key === 'page_size') {
      if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > (key === 'page' ? 1000 : 10)) invalid();
      output[key] = value;
    } else {
      if (typeof value !== 'string' || !value.trim() || value.length > (key === 'query' ? 100 : 128)) invalid();
      output[key] = value.trim();
    }
  }
  if (name === 'search_students' && !output.query && !output.group_id) invalid();
  if (paginated) { output.page ??= 1; output.page_size ??= 10; }
  if (name === 'search_calendar_events') {
    if (!validDate(output.start) || !validDate(output.end)) invalid();
    const days = (Date.parse(`${output.end}T00:00:00Z`) - Date.parse(`${output.start}T00:00:00Z`)) / 86400000;
    if (days <= 0 || days > 93) invalid();
  }
  if (name === 'get_domain_catalog' && !['student_statuses', 'account_entry_types', 'payment_methods', 'calendar_event_statuses'].includes(output.catalog as string)) invalid();
  return output;
}
