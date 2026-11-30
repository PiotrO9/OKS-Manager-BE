import { EventType, Role } from '@prisma/client';
import { AppError } from '../../lib/http/AppError';
import { getPrisma } from '../../lib/prisma';
import { ACTIVE_INSTRUCTOR_USER_WHERE } from '../instructor/access';
import { yyyymmddToDate } from '../instructor-availability/time';
import { buildDateRangeWhere } from './dateRange';
import { lessonInclude, eventInclude } from './includes';
import { mapInstructorEvent, mapLesson, mergeScheduleItems } from './mappers';
import type { ScheduleActor, LessonRow, EventRow } from './types';

export async function getSchoolSchedule(
	actor: ScheduleActor,
	{
		schoolId,
		dateFrom,
		dateTo,
		includeInstructorDetails,
	}: {
		schoolId: string;
		dateFrom: string;
		dateTo: string;
		includeInstructorDetails?: 'true';
	},
) {
	if (actor.role !== Role.MANAGER && actor.role !== Role.ADMIN) {
		throw AppError.forbidden('Forbidden');
	}
	const prisma = getPrisma();
	const day = dateFrom === dateTo ? yyyymmddToDate(dateFrom) : undefined;
	const schoolFilter = {
		id: schoolId,
		deletedAt: null,
		...(actor.role === Role.MANAGER ? { ownerId: actor.id } : {}),
	};
	const school = await prisma.drivingSchool.findFirst({
		where: schoolFilter,
		select: {
			instructorSchools: {
				where: { instructor: { user: ACTIVE_INSTRUCTOR_USER_WHERE } },
				orderBy: { instructor: { createdAt: 'asc' } },
				select: {
					instructor: {
						select: {
							id: true,
							user: {
								select: {
									firstName: true,
									lastName: true,
									...(includeInstructorDetails
										? {
												id: true,
												profile: {
													select: { avatarUrl: true },
												},
											}
										: {}),
								},
							},
							...(day
								? {
										leaves: {
											where: {
												startDate: { lte: day },
												endDate: { gte: day },
											},
											select: { id: true },
											take: 1,
										},
										workingHours: {
											where: {
												date: day,
												isDayOff: true,
											},
											select: { id: true },
										},
									}
								: {}),
						},
					},
				},
			},
		},
	});
	if (!school) throw AppError.forbidden('Forbidden');
	const instructors = school.instructorSchools.map(({ instructor }) => {
		let absence: 'leave' | 'day_off' | undefined;
		if (day && instructor.leaves?.length) absence = 'leave';
		else if (day && instructor.workingHours?.length) absence = 'day_off';
		const { firstName, lastName } = instructor.user;
		return {
			id: instructor.id,
			firstName,
			lastName,
			absence,
			...(includeInstructorDetails
				? {
						userId: instructor.user.id,
						avatarUrl: instructor.user.profile?.avatarUrl ?? null,
					}
				: {}),
		};
	});
	const ids = instructors.map((row) => row.id);
	if (!ids.length) return { instructors, items: [], failedInstructorIds: [] };
	const [lessons, events] = await Promise.allSettled([
		prisma.lesson.findMany({
			where: {
				...buildDateRangeWhere(dateFrom, dateTo, true),
				instructorId: { in: ids },
				course: { deletedAt: null, school: schoolFilter },
			},
			include: lessonInclude,
		}),
		prisma.instructorEvent.findMany({
			where: {
				...buildDateRangeWhere(dateFrom, dateTo),
				instructorId: { in: ids },
				school: schoolFilter,
				isActive: true,
			},
			include: eventInclude,
		}),
	]);
	if (lessons.status === 'rejected' && events.status === 'rejected')
		throw lessons.reason;
	const items = mergeScheduleItems(
		lessons.status === 'fulfilled'
			? lessons.value.map((row) =>
					mapLesson(row as LessonRow, {
						includeInstructor: true,
						includeStudent: true,
					}),
				)
			: [],
		events.status === 'fulfilled'
			? events.value.map((row) =>
					mapInstructorEvent(row as EventRow, {
						includeInstructor: true,
						includeStudents: true,
					}),
				)
			: [],
	);
	return {
		instructors,
		items: items.map((item) => {
			if (
				!item.instructor ||
				(item.kind === 'instructor_event' &&
					item.eventType === EventType.THEORY)
			)
				return item;
			const { id, firstName, lastName } = item.instructor;
			return { ...item, instructor: { id, firstName, lastName } };
		}),
		failedInstructorIds:
			lessons.status === 'rejected' || events.status === 'rejected'
				? ids
				: [],
	};
}
