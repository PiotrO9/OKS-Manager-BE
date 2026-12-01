import { Router } from 'express';
import {
	getPracticeNoteHandler,
	putPracticeNoteHandler,
} from '../controllers/lessonPracticeNote.controller';
import {
	cancelOwnLessonHandler,
	confirmLessonNoShowHandler,
	getLessonHandler,
	getLessonBookingOptionsHandler,
	getLessonInstructorOptionsHandler,
	getLessonRatingHandler,
	getLessonStudentContactHandler,
	patchLessonHandler,
	postLessonHandler,
	postOwnLessonHandler,
	postLessonRatingHandler,
} from '../controllers/lesson.controller';
import { asyncHandler } from '../lib/http/asyncHandler';
import {
	authMiddleware,
	requireMinRole,
	requireRole,
} from '../middleware/auth.middleware';

function createLessonsRouter() {
	const router = Router();
	router.get(
		'/:lessonId/practice-note',
		authMiddleware,
		requireRole('INSTRUCTOR'),
		asyncHandler(getPracticeNoteHandler),
	);
	router.put(
		'/:lessonId/practice-note',
		authMiddleware,
		requireRole('INSTRUCTOR'),
		asyncHandler(putPracticeNoteHandler),
	);
	router.patch(
		'/:lessonId/no-show',
		authMiddleware,
		requireRole('MANAGER'),
		asyncHandler(confirmLessonNoShowHandler),
	);
	router.get(
		'/booking-options',
		authMiddleware,
		requireMinRole('MANAGER'),
		asyncHandler(getLessonBookingOptionsHandler),
	);

	router.post(
		'/',
		authMiddleware,
		requireMinRole('MANAGER'),
		asyncHandler(postLessonHandler),
	);

	router.post(
		'/me',
		authMiddleware,
		requireRole('STUDENT'),
		asyncHandler(postOwnLessonHandler),
	);

	router.patch(
		'/:lessonId/cancel',
		authMiddleware,
		requireRole('STUDENT'),
		asyncHandler(cancelOwnLessonHandler),
	);

	router.post(
		'/:lessonId/rating',
		authMiddleware,
		requireRole('STUDENT'),
		asyncHandler(postLessonRatingHandler),
	);

	router.get(
		'/:lessonId/rating',
		authMiddleware,
		requireRole('STUDENT'),
		asyncHandler(getLessonRatingHandler),
	);

	router.get(
		'/:id/student-contact',
		authMiddleware,
		requireRole('INSTRUCTOR'),
		asyncHandler(getLessonStudentContactHandler),
	);
	router.get(
		'/:id/instructor-options',
		authMiddleware,
		requireMinRole('MANAGER'),
		asyncHandler(getLessonInstructorOptionsHandler),
	);
	router.get(
		'/:id',
		authMiddleware,
		requireMinRole('MANAGER'),
		asyncHandler(getLessonHandler),
	);

	router.patch(
		'/:id',
		authMiddleware,
		requireMinRole('MANAGER'),
		asyncHandler(patchLessonHandler),
	);

	return router;
}

export { createLessonsRouter };
