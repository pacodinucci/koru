import { hasReadPermission, isReadToolName, readToolPermission, validateReadArguments, ReadToolError } from './contracts.ts';
import type { ReadActor, ReadHandler, ReadResult } from './contracts.ts';

export type ReadGateway = {
  capabilities(actor: ReadActor): string[];
  execute(actor: ReadActor, name: string, input: unknown): Promise<ReadResult & { source: { system: 'koru'; queried_at: string } }>;
};
function unavailable(): never { throw new ReadToolError(503, 'Consulta no disponible'); }
function validateResult(result: ReadResult) {
  if (!result || !['ok','no_matches','not_found','unavailable','needs_clarification'].includes(result.status) || !Object.hasOwn(result, 'data') || Object.keys(result).some(key => !['status','data','pagination'].includes(key))) unavailable();
  if (result.data !== null && typeof result.data !== 'object') unavailable();
  let nodes = 0;
  function visit(value: unknown, depth: number): void {
    if (++nodes > 3000 || depth > 8) unavailable();
    if (value === null || typeof value === 'boolean') return;
    if (typeof value === 'string') { if (value.length > 5000) unavailable(); return; }
    if (typeof value === 'number') { if (!Number.isFinite(value)) unavailable(); return; }
    if (Array.isArray(value)) { if (value.length > 100) unavailable(); for (const item of value) visit(item,depth+1); return; }
    if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) unavailable();
    for (const [key, item] of Object.entries(value)) {
      // These fields are never valid in the deliberately narrow consultation DTOs.
      if (['password','token','sessionToken','medicalProfile','medical_profile','questionnaire','psychopedagogy'].includes(key)) unavailable();
      visit(item,depth+1);
    }
  }
  visit(result,0);
  if (result.pagination) {
    const p=result.pagination;
    if (Object.keys(p).sort().join(',') !== 'has_more,page,page_size,total' || !Number.isSafeInteger(p.page) || p.page<1 || p.page>1000 || !Number.isSafeInteger(p.page_size) || p.page_size<1 || p.page_size>10 || !Number.isSafeInteger(p.total) || p.total<0 || typeof p.has_more!=='boolean') unavailable();
    if (p.has_more !== (p.page*p.page_size<p.total) || !Array.isArray(result.data) || result.data.length>p.page_size) unavailable();
  }
  if (Buffer.byteLength(JSON.stringify(result),'utf8')>32000) unavailable();
}
export function createReadGateway(handlers: Record<string,ReadHandler>, now:()=>Date=()=>new Date()): ReadGateway {
  for (const name of Object.keys(handlers)) if (!isReadToolName(name)) throw new Error('Unknown registered read capability');
  return {
    capabilities(actor) {
      return ['search_public_posts',...Object.keys(handlers).filter(name=>{
        if (name==='get_domain_catalog') return ['students.view','families.view','calendar.view'].some(key=>actor.permissionKeys.includes(key));
        return actor.permissionKeys.includes(readToolPermission(name as Parameters<typeof readToolPermission>[0],{}));
      })];
    },
    async execute(actor,name,input) {
      if (!isReadToolName(name) || !handlers[name]) throw new ReadToolError(400,'Solicitud inválida');
      const args=validateReadArguments(name,input);
      hasReadPermission(actor,readToolPermission(name,args));
      const result=await handlers[name](args,actor);
      validateResult(result);
      return {...result,source:{system:'koru',queried_at:now().toISOString()}};
    },
  };
}
export function createCatalogHandler(values: Record<'student_statuses'|'account_entry_types'|'payment_methods'|'calendar_event_statuses',readonly string[]>): ReadHandler {
  return async(input,actor)=>{
    const args=validateReadArguments('get_domain_catalog',input);
    hasReadPermission(actor,readToolPermission('get_domain_catalog',args));
    const catalog=args.catalog as keyof typeof values;
    return {status:'ok',data:{catalog,values:[...values[catalog]]}};
  };
}
