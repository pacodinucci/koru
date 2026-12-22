import type { Prisma, PrismaClient } from '@prisma/client';
import {
  studentGroupWhereForViewer,
  studentWhereForViewer,
  type StudentViewer,
} from '../../students/lib/student-read-scope.ts';
import {
  hasReadPermission,
  ReadToolError,
  validateReadArguments,
  type ReadActor,
  type ReadHandler,
  type ReadResult,
} from './contracts.ts';

// Only read delegates are required; no service that materializes data on read.
type PeoplePrisma = {
  student: Pick<PrismaClient['student'], 'findMany' | 'findFirst' | 'count'>;
  studentGroup: Pick<PrismaClient['studentGroup'], 'findMany' | 'count'>;
};
const studentSelect = {
  id: true,
  firstName: true,
  lastName: true,
  status: true,
  group: { select: { id: true, name: true } },
} as const satisfies Prisma.StudentSelect;
const overviewSelect = { ...studentSelect, familyId: true } as const satisfies Prisma.StudentSelect;
const groupSelect = { id: true, name: true, ageRange: true } as const satisfies Prisma.StudentGroupSelect;
type StudentProjection = Prisma.StudentGetPayload<{ select: typeof studentSelect }>;

function studentDto(student: StudentProjection) {
  return {
    id: student.id,
    first_name: student.firstName,
    last_name: student.lastName,
    status: student.status,
    group: { id: student.group.id, name: student.group.name },
  };
}
function viewerFor(actor: ReadActor): StudentViewer {
  // ReadActor is supplied by the trusted gateway; still fail closed for unknown roles.
  switch (actor.role) {
    case 'ADMIN': case 'ADMIN_OPERATOR': case 'ADMIN_TEACHER': case 'SUPERADMIN':
    case 'TEACHER': case 'PSYCHOPEDAGOGY_TEACHER': case 'PARENT':
      return { id: actor.id, role: actor.role };
    default: throw new ReadToolError(403, 'Acceso denegado');
  }
}
function pageResult(data: object[], total: number, page: number, pageSize: number): ReadResult {
  return {
    status: data.length ? 'ok' : 'no_matches',
    data,
    pagination: { page, page_size: pageSize, total, has_more: page * pageSize < total },
  };
}

export function createPeopleHandlers(prisma: PeoplePrisma): Record<string, ReadHandler> {
  return {
    search_students: async (input, actor) => {
      hasReadPermission(actor, 'students.view');
      const args = validateReadArguments('search_students', input);
      const viewer = viewerFor(actor);
      const page = args.page as number;
      const pageSize = args.page_size as number;
      const where: Prisma.StudentWhereInput = {
        AND: [
          studentWhereForViewer(viewer) ?? {},
          ...(args.query ? [{ OR: [
            { firstName: { contains: args.query as string, mode: 'insensitive' as const } },
            { lastName: { contains: args.query as string, mode: 'insensitive' as const } },
          ] }] : []),
          ...(args.group_id ? [{ groupId: args.group_id as string }] : []),
        ],
      };
      const [students, total] = await Promise.all([
        prisma.student.findMany({
          where,
          select: studentSelect,
          orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        prisma.student.count({ where }),
      ]);
      return pageResult(students.map(studentDto), total, page, pageSize);
    },
    get_student_overview: async (input, actor) => {
      hasReadPermission(actor, 'students.view');
      const args = validateReadArguments('get_student_overview', input);
      const student = await prisma.student.findFirst({
        where: { AND: [{ id: args.student_id as string }, studentWhereForViewer(viewerFor(actor)) ?? {}] },
        select: overviewSelect,
      });
      if (!student) return { status: 'not_found', data: null };
      // students.view already permits this relationship. A link is not family contact access.
      return { status: 'ok', data: { ...studentDto(student), family_id: student.familyId } };
    },
    list_groups: async (input, actor) => {
      hasReadPermission(actor, 'students.view');
      const args = validateReadArguments('list_groups', input);
      const page = args.page as number;
      const pageSize = args.page_size as number;
      const where: Prisma.StudentGroupWhereInput = {
        AND: [
          studentGroupWhereForViewer(viewerFor(actor)),
          ...(args.query ? [{ name: { contains: args.query as string, mode: 'insensitive' as const } }] : []),
        ],
      };
      const [groups, total] = await Promise.all([
        prisma.studentGroup.findMany({
          where,
          select: groupSelect,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        prisma.studentGroup.count({ where }),
      ]);
      return pageResult(groups.map(group => ({ id: group.id, name: group.name, age_range: group.ageRange })), total, page, pageSize);
    },
  };
}
