import { LessonStatus, LessonType, Role } from '@prisma/client';
import { AppError } from '../../lib/http/AppError';
import { getPrisma } from '../../lib/prisma';
import {
	assertActorCanBookLessonForCourse,
	loadStudentProfileIdForUser,
} from './bookingRules';
import { mapLessonRowToDto, type LessonDto } from './dtoMappers';
import type { CancelOwnLessonBody } from '../../schemas/lesson.schemas';
import { maxStudentCancellationNoticeHours } from './studentCancellationPolicy';

const prisma = getPrisma();

export async function cancelLesson(
	actor: { id: string; role: Role },
	lessonId: string,
): Promise<{ lesson: LessonDto }> {
	const existing = await prisma.lesson.findFirst({
		where: { id: lessonId, deletedAt: null },
		select: {
			id: true,
			status: true,
			courseId: true,
			studentId: true,
			instructorId: true,
			vehicleId: true,
			lessonType: true,
			startTime: true,
			endTime: true,
			createdAt: true,
			course: { select: { schoolId: true } },
		},
	});

	if (!existing) {
		throw AppError.notFound('Lesson not found');
	}

	await assertActorCanBookLessonForCourse(actor, existing.course.schoolId);

	if (existing.status === LessonStatus.COMPLETED) {
		throw AppError.badRequest('Cannot cancel a completed lesson');
	}
	if (existing.status === LessonStatus.CANCELLED) {
		throw AppError.badRequest('Lesson is already cancelled');
	}
	if (existing.status !== LessonStatus.SCHEDULED) {
		throw AppError.badRequest('Only scheduled lessons can be cancelled');
	}
	const now = new Date();
	if (existing.startTime <= now) {
		throw AppError.badRequest(
			'Cannot cancel a lesson that has already started',
		);
	}

	const rows = await prisma.lesson.updateManyAndReturn({
		where: {
			id: lessonId,
			status: LessonStatus.SCHEDULED,
			startTime: { gt: now },
			deletedAt: null,
		},
		data: {
			status: LessonStatus.CANCELLED,
			cancelledAt: now,
			cancelledByUserId: actor.id,
		},
		select: {
			id: true,
			courseId: true,
			studentId: true,
			instructorId: true,
			vehicleId: true,
			lessonType: true,
			startTime: true,
			endTime: true,
			status: true,
			createdAt: true,
		},
	});
	const row = rows[0];
	if (!row) {
		throw AppError.conflict('Lesson is no longer cancellable');
	}

	return { lesson: mapLessonRowToDto(row) };
}

export async function cancelOwnLesson(
	actor: { id: string; role: Role },
	lessonId: string,
	expected: CancelOwnLessonBody,
): Promise<{ lesson: LessonDto }> {
	if (actor.role !== Role.STUDENT) {
		throw AppError.forbidden('Forbidden');
	}

	const studentProfileId = await loadStudentProfileIdForUser(actor.id);
	return prisma.$transaction(async (tx) => {
		// Evaluate the server clock after a concurrent edit releases the lesson lock.
		await tx.$queryRaw`SELECT id FROM lessons WHERE id = ${lessonId}::uuid AND student_id = ${studentProfileId}::uuid FOR UPDATE`;
		const existing = await tx.lesson.findFirst({
			where: { id: lessonId, deletedAt: null },
			select: {
				id: true,
				status: true,
				studentId: true,
				lessonType: true,
				startTime: true,
				endTime: true,
			},
		});

		if (!existing) {
			throw AppError.notFound('Lesson not found');
		}

		if (existing.studentId !== studentProfileId) {
			throw AppError.forbidden('Forbidden');
		}

		if (existing.lessonType !== LessonType.PRACTICE) {
			throw AppError.badRequest('Only practice lessons can be cancelled');
		}

		if (existing.status === LessonStatus.COMPLETED) {
			throw AppError.badRequest('Cannot cancel a completed lesson');
		}
		if (existing.status === LessonStatus.CANCELLED) {
			throw AppError.conflict('Lesson is already cancelled').withCode(
				'LESSON_ALREADY_CANCELLED',
			);
		}
		if (existing.status !== LessonStatus.SCHEDULED) {
			throw AppError.badRequest(
				'Only scheduled lessons can be cancelled',
			);
		}
		if (
			existing.startTime.getTime() !==
				Date.parse(expected.expectedStartTime) ||
			existing.endTime.getTime() !== Date.parse(expected.expectedEndTime)
		) {
			throw AppError.conflict(
				'Lesson time changed. Refresh and confirm the new time.',
			).withCode('LESSON_CHANGED', {
				currentStartTime: existing.startTime.toISOString(),
				currentEndTime: existing.endTime.toISOString(),
			});
		}
		const now = new Date();
		const maxNoticeHours = maxStudentCancellationNoticeHours(
			existing.startTime,
			now,
		);
		if (maxNoticeHours < 0) throw deadlinePassed();

		const rows = await tx.lesson.updateManyAndReturn({
			where: {
				id: lessonId,
				studentId: studentProfileId,
				lessonType: LessonType.PRACTICE,
				status: LessonStatus.SCHEDULED,
				startTime: existing.startTime,
				endTime: existing.endTime,
				deletedAt: null,
				// Check the current policy in the write itself, including schools without settings.
				course: {
					school: {
						OR: [
							{ settings: null },
							{
								settings: {
									studentCancellationNoticeHours: {
										lte: maxNoticeHours,
									},
								},
							},
						],
					},
				},
			},
			data: {
				status: LessonStatus.CANCELLED,
				cancelledAt: now,
				cancelledByUserId: actor.id,
			},
			select: {
				id: true,
				courseId: true,
				studentId: true,
				instructorId: true,
				vehicleId: true,
				lessonType: true,
				startTime: true,
				endTime: true,
				status: true,
				createdAt: true,
			},
		});
		const row = rows[0];

		if (!row) {
			throw deadlinePassed();
		}

		return { lesson: mapLessonRowToDto(row) };
	});
}

function deadlinePassed() {
	return AppError.conflict(
		'The self-cancellation deadline has passed. Contact the office.',
	).withCode('CANCELLATION_DEADLINE_PASSED');
}
