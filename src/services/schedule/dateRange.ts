import { LessonStatus } from '@prisma/client';
import { polishDayBounds } from '../../lib/polishScheduleTime';

export function buildDateRangeWhere(
	dateFrom: string,
	dateTo: string,
	excludeCancelled = false,
) {
	const overlap = {
		startTime: { lt: polishDayBounds(dateTo).end },
		endTime: { gt: polishDayBounds(dateFrom).start },
	};
	if (excludeCancelled) {
		return {
			...overlap,
			status: { not: LessonStatus.CANCELLED },
		};
	}
	return overlap;
}
