import 'server-only';
import { prisma } from '@/lib/prisma';
import { getActualAuthenticatedUser } from '@/modules/auth/server/auth-guards';
import { AgentService, AgentError } from './core';
import { createAgentRepository } from './repository';
import { ConfigurationService } from './configuration';
import { createConfigurationRepository } from './configuration-repository';
import { createActualAgentIdentity } from './identity';
import { AccountEntryType, CalendarEventStatus, PaymentMethod, StudentStatus } from '@prisma/client';
import { createReadGateway, createCatalogHandler } from './read-tools/gateway';
import { createPeopleHandlers } from './read-tools/people';
import { createCalendarHandlers } from './read-tools/calendar';
import { createFamilyHandlers } from './read-tools/families';

// AuthenticatedUser omits isActive. Re-read the actual record so inactive/missing
// assigned roles fail closed, even for SUPERADMIN and legacy permission fallbacks.
export const actualAgentActor = createActualAgentIdentity(getActualAuthenticatedUser, id =>
  prisma.user.findUnique({ where: { id }, select: { id: true, name: true, role: true, accessRoleId: true, accessRole: { select: { isActive: true } } } }),
);
const readGateway = createReadGateway({
  ...createPeopleHandlers(prisma),
  ...createCalendarHandlers(prisma),
  ...createFamilyHandlers(prisma),
  get_domain_catalog: createCatalogHandler({
    student_statuses: Object.values(StudentStatus),
    account_entry_types: Object.values(AccountEntryType),
    payment_methods: Object.values(PaymentMethod),
    calendar_event_statuses: Object.values(CalendarEventStatus),
  }),
});
export const agentService = new AgentService(actualAgentActor, createAgentRepository(prisma), readGateway);

export const configurationService = new ConfigurationService(() => agentService.authorize(), createConfigurationRepository(prisma));

export async function getAgentAdminView() {
  await agentService.authorize();
  const [settings, configuration, knowledge] = await Promise.all([
    createAgentRepository(prisma).getSettings(),
    configurationService.view(),
    prisma.agentKnowledge.findMany({ orderBy: { id: 'desc' }, take: 100, include: { revisions: { orderBy: { revision: 'desc' }, take: 1 } } }),
  ]);
  return { settings, knowledge, configuration };
}
export function adminError(error: unknown) {
  return error instanceof AgentError ? error.message : 'No se pudo completar la operación';
}
