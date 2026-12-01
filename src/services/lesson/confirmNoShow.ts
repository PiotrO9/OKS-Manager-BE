import { LessonStatus, LessonType, Role } from '@prisma/client';
import { AppError } from '../../lib/http/AppError';
import { getPrisma } from '../../lib/prisma';
import type { ExpectedLessonTime } from '../../schemas/lesson.schemas';

export async function confirmLessonNoShow(
	actor: { id: string; role: Role },
	lessonId: string,
	expected: ExpectedLessonTime,
) {
	if (actor.role !== Role.MANAGER) throw AppError.forbidden('Forbidden');
	const db = getPrisma();
	const scope = {
		id: lessonId,
		deletedAt: null,
		course: {
			deletedAt: null,
			school: { ownerId: actor.id, deletedAt: null },
		},
	};
	const startTime = new Date(expected.expectedStartTime);
	const endTime = new Date(expected.expectedEndTime);
	const now = new Date();
	const select = { id: true, status: true, noShowConfirmedAt: true } as const;
	const [updated] = await db.lesson.updateManyAndReturn({
		where: {
			...scope,
			lessonType: LessonType.PRACTICE,
			status: LessonStatus.SCHEDULED,
			startTime,
			endTime: { equals: endTime, lte: now },
		},
		data: {
			status: LessonStatus.NO_SHOW,
			noShowConfirmedAt: now,
			noShowConfirmedByUserId: actor.id,
		},
		select,
	});
	if (updated) return updated;

	const current = await db.lesson.findFirst({
		where: scope,
		select: { ...select, lessonType: true, startTime: true, endTime: true },
	});
	if (!current) throw AppError.notFound('Lesson not found');
	if (
		current.status === LessonStatus.NO_SHOW &&
		current.lessonType === LessonType.PRACTICE &&
		current.startTime.getTime() === startTime.getTime() &&
		current.endTime.getTime() === endTime.getTime()
	) {
		return {
			id: current.id,
			status: current.status,
			noShowConfirmedAt: current.noShowConfirmedAt,
		};
	}
	throw AppError.conflict(
		'Lesson cannot be marked as a no-show. Refresh the schedule.',
	).withCode('LESSON_NO_SHOW_CONFLICT');
}
