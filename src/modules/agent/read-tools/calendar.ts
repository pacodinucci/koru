import type { Prisma, PrismaClient } from '@prisma/client';
import { getCalendarReadWhere } from '../../calendar/server/calendar-access.ts';
import { hasReadPermission, validateReadArguments, type ReadHandler } from './contracts.ts';

// Intentionally excludes description, creator, recipients, attendance and sync metadata.
const eventSelect = {
  id: true,
  title: true,
  startsAt: true,
  endsAt: true,
  location: true,
  allDay: true,
  status: true,
} satisfies Prisma.CalendarEventSelect;

type EventProjection = Prisma.CalendarEventGetPayload<{ select: typeof eventSelect }>;
type CalendarReadClient = { calendarEvent: Pick<PrismaClient['calendarEvent'], 'findMany' | 'findFirst' | 'count'> };

function eventDto(event: EventProjection) {
  return {
    id: event.id,
    title: event.title.slice(0, 300),
    starts_at: event.startsAt.toISOString(),
    ends_at: event.endsAt.toISOString(),
    location: event.location === null ? null : event.location.slice(0, 500),
    all_day: event.allDay,
    status: event.status,
  };
}

export function createCalendarHandlers(prisma: CalendarReadClient): Record<string, ReadHandler> {
  return {
    search_calendar_events: async (input, actor) => {
      hasReadPermission(actor, 'calendar.view');
      const args = validateReadArguments('search_calendar_events', input);
      const page = args.page as number;
      const pageSize = args.page_size as number;
      const where: Prisma.CalendarEventWhereInput = {
        AND: [
          await getCalendarReadWhere(actor),
          {
            startsAt: { lt: new Date(`${args.end}T00:00:00.000Z`) },
            endsAt: { gte: new Date(`${args.start}T00:00:00.000Z`) },
          },
        ],
      };
      const [events, total] = await Promise.all([
        prisma.calendarEvent.findMany({
          where,
          select: eventSelect,
          orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        prisma.calendarEvent.count({ where }),
      ]);
      return {
        status: events.length ? 'ok' : 'no_matches',
        data: events.map(eventDto),
        pagination: { page, page_size: pageSize, total, has_more: page * pageSize < total },
      };
    },
    get_calendar_event: async (input, actor) => {
      hasReadPermission(actor, 'calendar.view');
      const args = validateReadArguments('get_calendar_event', input);
      const event = await prisma.calendarEvent.findFirst({
        where: { AND: [await getCalendarReadWhere(actor), { id: args.event_id as string }] },
        select: eventSelect,
      });
      return event ? { status: 'ok', data: eventDto(event) } : { status: 'not_found', data: null };
    },
  };
}
