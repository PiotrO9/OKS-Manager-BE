import { Prisma, Role } from '@prisma/client';
import { AppError } from '../../lib/http/AppError';
import { getPrisma } from '../../lib/prisma';
import { runScheduleWriteTransaction } from '../schedule-validation/transaction';

type Actor = { id: string; role: Role };
const noteSelect = {
	text: true,
	updatedAt: true,
	authorUserId: true,
	author: { select: { firstName: true, lastName: true } },
} satisfies Prisma.LessonPracticeNoteSelect;

type PracticeNote = Prisma.LessonPracticeNoteGetPayload<{
	select: typeof noteSelect;
}>;

function noteDto(note: PracticeNote, lessonStartTime: Date) {
	return {
		text: note.text,
		authorName: `${note.author.firstName} ${note.author.lastName}`.trim(),
		lessonStartTime: lessonStartTime.toISOString(),
		updatedAt: note.updatedAt.toISOString(),
	};
}

async function assignedLesson(
	tx: Prisma.TransactionClient,
	actor: Actor,
	lessonId: string,
) {
	if (actor.role !== Role.INSTRUCTOR) throw AppError.forbidden('Forbidden');
	const lesson = await tx.lesson.findFirst({
		where: {
			id: lessonId,
			deletedAt: null,
			lessonType: 'PRACTICE',
			instructorProfile: { userId: actor.id },
			course: {
				deletedAt: null,
				school: {
					deletedAt: null,
					instructorSchools: {
						some: { instructor: { userId: actor.id } },
					},
				},
			},
			OR: [
				{ status: 'COMPLETED' },
				{ status: 'SCHEDULED', startTime: { gt: new Date() } },
			],
		},
		select: {
			courseId: true,
			studentId: true,
			status: true,
			startTime: true,
			course: { select: { name: true } },
			practiceNote: { select: noteSelect },
		},
	});
	if (!lesson) throw AppError.notFound('Lesson not found');
	return lesson;
}

export async function getPracticeNote(actor: Actor, lessonId: string) {
	return getPrisma().$transaction(
		async (tx) => {
			const lesson = await assignedLesson(tx, actor, lessonId);
			const courseName = lesson.course.name;
			if (lesson.status === 'COMPLETED') {
				const note = lesson.practiceNote;
				return {
					mode:
						note && note.authorUserId !== actor.id
							? 'read'
							: 'edit',
					courseName,
					note: note ? noteDto(note, lesson.startTime) : null,
				};
			}

			const previous = await tx.lesson.findFirst({
				where: {
					courseId: lesson.courseId,
					studentId: lesson.studentId,
					lessonType: 'PRACTICE',
					status: 'COMPLETED',
					deletedAt: null,
					endTime: { lte: lesson.startTime },
					practiceNote: { isNot: null },
				},
				orderBy: [{ startTime: 'desc' }, { id: 'desc' }],
				select: {
					startTime: true,
					practiceNote: { select: noteSelect },
				},
			});
			return {
				mode: 'read',
				courseName,
				note: previous?.practiceNote
					? noteDto(previous.practiceNote, previous.startTime)
					: null,
			};
		},
		{ isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
	);
}

export async function putPracticeNote(
	actor: Actor,
	lessonId: string,
	text: string,
) {
	return runScheduleWriteTransaction(async (tx) => {
		const lesson = await assignedLesson(tx, actor, lessonId);
		if (lesson.status !== 'COMPLETED')
			throw AppError.conflict('Lesson must be completed');
		let note = lesson.practiceNote;
		if (note && note.authorUserId !== actor.id)
			throw AppError.forbidden('Forbidden');

		if (note && !text) {
			await tx.lessonPracticeNote.delete({ where: { lessonId } });
			note = null;
		} else if (text && text !== note?.text) {
			await tx.lessonPracticeNote.upsert({
				where: { lessonId },
				create: { lessonId, authorUserId: actor.id, text },
				update: { text },
				select: { lessonId: true },
			});
			note = await tx.lessonPracticeNote.findUniqueOrThrow({
				where: { lessonId },
				select: noteSelect,
			});
		}
		return {
			mode: 'edit',
			courseName: lesson.course.name,
			note: note ? noteDto(note, lesson.startTime) : null,
		};
	});
}
