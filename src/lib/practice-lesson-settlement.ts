import { LessonStatus } from '@prisma/client';

type PracticeLesson = {
	status: LessonStatus;
	startTime: Date;
	endTime: Date;
};

/** A single practice Lesson is the accounting source. InstructorEvent records are independent. */
export function getPracticeLessonSettlement(lesson: PracticeLesson) {
	const minutes = Math.round(
		(lesson.endTime.getTime() - lesson.startTime.getTime()) / 60_000,
	);
	const completed = lesson.status === LessonStatus.COMPLETED;
	const noShow = lesson.status === LessonStatus.NO_SHOW;
	return {
		packageMinutes: lesson.status === LessonStatus.CANCELLED ? 0 : minutes,
		drivenMinutes: completed ? minutes : 0,
		instructorCreditedMinutes: completed || noShow ? minutes : 0,
	};
}
