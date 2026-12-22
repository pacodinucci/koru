import type { Actor } from './core.ts';

// The first callback must be getActualAuthenticatedUser, never development-view identity.
// A narrow dependency seam keeps the live authorization boundary testable without auth/DB.
export function createActualAgentIdentity(
  getActual: () => Promise<{ id: string; permissionKeys?: readonly string[]; familyId?: string | null } | null>,
  readActualRecord: (id: string) => Promise<(Omit<Actor, 'accessRoleActive'> & { accessRole: { isActive: boolean } | null }) | null>,
): () => Promise<Actor | null> {
  return async () => {
    const actual = await getActual();
    if (!actual) return null;
    const row = await readActualRecord(actual.id);
    return row ? {
      id: row.id, name: row.name, role: row.role, accessRoleId: row.accessRoleId, accessRoleActive: row.accessRole?.isActive ?? null,
      ...(actual.permissionKeys ? { permissionKeys: [...actual.permissionKeys] } : {}),
      ...(Object.hasOwn(actual, 'familyId') ? { familyId: actual.familyId ?? null } : {}),
    } : null;
  };
}
