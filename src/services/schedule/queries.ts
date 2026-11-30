import { Role } from '@prisma/client';
import { AppError } from '../../lib/http/AppError';
import { getPrisma } from '../../lib/prisma';
import type {
	ScheduleManagerQuery,
	ScheduleMeQuery,
} from '../../schemas/schedule.schemas';
import { resolveStudentSchoolByProfileId } from '../students/schoolResolver';
import { assertActorCanReadSchoolSchedule } from './access';
import { assertActorCanManageAvailability } from '../instructor-availability.service';
import { buildDateRangeWhere } from './dateRange';
import { studentCancellationPolicy } from '../lesson/studentCancellationPolicy';
import { eventInclude, lessonInclude } from './includes';
import { mapInstructorEvent, mapLesson, mergeScheduleItems } from './mappers';
import type {
	EventRow,
	LessonRow,
	ScheduleActor,
	ScheduleItemDto,
} from './types';

const prisma = getPrisma();

export async function getMySchedule(
	actor: ScheduleActor,
	query: ScheduleMeQuery,
): Promise<{ items: ScheduleItemDto[] }> {
	if (actor.role === Role.MANAGER || actor.role === Role.ADMIN) {
		throw AppError.forbidden('Forbidden');
	}

	const where = buildDateRangeWhere(query.dateFrom, query.dateTo, true);

	if (actor.role === Role.INSTRUCTOR) {
		const profile = await prisma.instructorProfile.findUnique({
			where: { userId: actor.id },
			select: { id: true },
		});
		if (!profile) {
			throw AppError.notFound('Instructor profile not found');
		}
		const eventWhere = buildDateRangeWhere(
			query.dateFrom,
			query.dateTo,
			false,
		);
		const [lessonRows, eventRows] = await Promise.all([
			prisma.lesson.findMany({
				where: { ...where, instructorId: profile.id },
				include: lessonInclude,
				orderBy: { startTime: 'asc' },
			}),
			prisma.instructorEvent.findMany({
				where: {
					...eventWhere,
					instructorId: profile.id,
					isActive: true,
				},
				include: eventInclude,
				orderBy: { startTime: 'asc' },
			}),
		]);
		const lessonItems = lessonRows.map((lessonRow) =>
			mapLesson(lessonRow as LessonRow, {
				includeInstructor: false,
				includeStudent: true,
			}),
		);
		const eventItems = eventRows.map((eventRow) =>
			mapInstructorEvent(eventRow as EventRow, {
				includeInstructor: false,
				includeStudents: true,
			}),
		);
		return { items: mergeScheduleItems(lessonItems, eventItems) };
	}

	if (actor.role === Role.STUDENT) {
		const profile = await prisma.studentProfile.findUnique({
			where: { userId: actor.id },
			select: { id: true },
		});
		if (!profile) {
			throw AppError.notFound('Student profile not found');
		}
		const eventWhere = buildDateRangeWhere(
			query.dateFrom,
			query.dateTo,
			false,
		);
		const [lessonRows, eventRows] = await Promise.all([
			prisma.lesson.findMany({
				where: { ...where, studentId: profile.id },
				include: {
					...lessonInclude,
					course: {
						select: {
							...lessonInclude.course.select,
							school: {
								select: {
									settings: {
										select: {
											studentCancellationNoticeHours: true,
										},
									},
								},
							},
						},
					},
				},
				orderBy: { startTime: 'asc' },
			}),
			prisma.instructorEvent.findMany({
				where: {
					...eventWhere,
					isActive: true,
					participants: { some: { studentId: profile.id } },
				},
				include: eventInclude,
				orderBy: { startTime: 'asc' },
			}),
		]);
		const now = new Date();
		const lessonItems = lessonRows.map((lessonRow) => ({
			...mapLesson(lessonRow as LessonRow, {
				includeInstructor: true,
				includeStudent: false,
				includeRating: true,
			}),
			...(lessonRow.lessonType === 'PRACTICE' &&
			lessonRow.status === 'SCHEDULED'
				? {
						studentCancellation: studentCancellationPolicy(
							lessonRow.startTime,
							lessonRow.course.school.settings
								?.studentCancellationNoticeHours ?? 0,
							now,
						),
					}
				: {}),
		}));
		const eventItems = eventRows.map((eventRow) =>
			mapInstructorEvent(eventRow as EventRow, {
				includeInstructor: true,
				includeStudents: false,
			}),
		);
		return { items: mergeScheduleItems(lessonItems, eventItems) };
	}

	throw AppError.forbidden('Forbidden');
}

export async function getScheduleForTarget(
	actor: ScheduleActor,
	query: ScheduleManagerQuery,
): Promise<{ items: ScheduleItemDto[] }> {
	if (actor.role !== Role.MANAGER && actor.role !== Role.ADMIN) {
		throw AppError.forbidden('Forbidden');
	}

	const where = buildDateRangeWhere(query.dateFrom, query.dateTo, true);

	const eventWhere = buildDateRangeWhere(query.dateFrom, query.dateTo, false);

	if (query.instructorId) {
		await assertActorCanManageAvailability(actor, query.instructorId);
		const schoolId = query.schoolId;
		if (schoolId) await assertActorCanReadSchoolSchedule(actor, schoolId);
		const schoolFilter =
			actor.role === Role.MANAGER || schoolId
				? {
						...(schoolId ? { id: schoolId } : {}),
						...(actor.role === Role.MANAGER
							? { ownerId: actor.id }
							: {}),
						deletedAt: null,
					}
				: undefined;
		const [lessonRows, eventRows] = await Promise.all([
			prisma.lesson.findMany({
				where: {
					...where,
					instructorId: query.instructorId,
					...(schoolFilter
						? {
								course: {
									deletedAt: null,
									school: schoolFilter,
								},
							}
						: {}),
				},
				include: lessonInclude,
				orderBy: { startTime: 'asc' },
			}),
			prisma.instructorEvent.findMany({
				where: {
					...eventWhere,
					instructorId: query.instructorId,
					isActive: true,
					...(schoolFilter ? { school: schoolFilter } : {}),
				},
				include: eventInclude,
				orderBy: { startTime: 'asc' },
			}),
		]);
		const lessonItems = lessonRows.map((lessonRow) =>
			mapLesson(lessonRow as LessonRow, {
				includeInstructor: false,
				includeStudent: true,
			}),
		);
		const eventItems = eventRows.map((eventRow) =>
			mapInstructorEvent(eventRow as EventRow, {
				includeInstructor: false,
				includeStudents: true,
			}),
		);
		return { items: mergeScheduleItems(lessonItems, eventItems) };
	}

	const schoolId =
		query.schoolId ??
		(await resolveStudentSchoolByProfileId(query.studentId!));
	await assertActorCanReadSchoolSchedule(actor, schoolId);

	const history = query.includeCancelled === 'true';
	const [lessonRows, eventRows] = await Promise.all([
		prisma.lesson.findMany({
			where: {
				...buildDateRangeWhere(query.dateFrom, query.dateTo, !history),
				deletedAt: null,
				studentId: query.studentId!,
				course: { schoolId, deletedAt: null },
			},
			include: {
				...lessonInclude,
				cancelledBy: history && {
					select: { firstName: true, lastName: true },
				},
			},
			orderBy: { startTime: 'asc' },
		}),
		prisma.instructorEvent.findMany({
			where: {
				...eventWhere,
				isActive: true,
				participants: { some: { studentId: query.studentId! } },
				schoolId,
				school: { deletedAt: null },
			},
			include: eventInclude,
			orderBy: { startTime: 'asc' },
		}),
	]);
	const lessonItems = lessonRows.map((lessonRow) => ({
		...mapLesson(lessonRow as LessonRow, {
			includeInstructor: true,
			includeStudent: false,
		}),
		...(history &&
			lessonRow.status === 'CANCELLED' && {
				cancellation: {
					at: lessonRow.cancelledAt?.toISOString() ?? null,
					by: lessonRow.cancelledBy ?? null,
				},
			}),
	}));
	const eventItems = eventRows.map((eventRow) =>
		mapInstructorEvent(eventRow as EventRow, {
			includeInstructor: true,
			includeStudents: false,
		}),
	);
	return { items: mergeScheduleItems(lessonItems, eventItems) };
}
