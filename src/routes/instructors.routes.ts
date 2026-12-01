import { Router } from 'express';
import {
	assignInstructorToSchool,
	deleteInstructor,
	getInstructorById,
	listInstructorsBySchool,
	patchInstructor,
} from '../controllers/instructors.controller';
import { listInstructorLessonRatingsHandler as listInstructorRatings } from '../controllers/lesson-rating.controller';
import { asyncHandler } from '../lib/http/asyncHandler';
import {
	authMiddleware,
	requireMinRole,
	requireRole,
} from '../middleware/auth.middleware';
import { getInstructorMonthlyReport } from '../controllers/instructorMonthlyReport.controller';
import { createInstructorAvailabilityRouter } from './instructor-availability.routes';

function createInstructorsRouter() {
	const router = Router();
	router.get(
		'/me/monthly-report',
		authMiddleware,
		requireRole('INSTRUCTOR'),
		asyncHandler(getInstructorMonthlyReport),
	);
	router.get(
		'/:instructorId/monthly-report',
		authMiddleware,
		requireMinRole('MANAGER'),
		asyncHandler(getInstructorMonthlyReport),
	);

	router.get(
		'/',
		authMiddleware,
		requireMinRole('MANAGER'),
		asyncHandler(listInstructorsBySchool),
	);
	router.get(
		'/:id',
		authMiddleware,
		requireMinRole('MANAGER'),
		asyncHandler(getInstructorById),
	);
	router.get(
		'/:id/ratings',
		authMiddleware,
		requireMinRole('MANAGER'),
		asyncHandler(listInstructorRatings),
	);
	router.post(
		'/:id/schools',
		authMiddleware,
		requireMinRole('MANAGER'),
		asyncHandler(assignInstructorToSchool),
	);
	router.put(
		'/:id/school',
		authMiddleware,
		requireMinRole('MANAGER'),
		asyncHandler(assignInstructorToSchool),
	);
	router.patch(
		'/:id',
		authMiddleware,
		requireMinRole('MANAGER'),
		asyncHandler(patchInstructor),
	);
	router.delete(
		'/:id',
		authMiddleware,
		requireMinRole('MANAGER'),
		asyncHandler(deleteInstructor),
	);

	router.use(
		'/:instructorId/availability',
		createInstructorAvailabilityRouter(),
	);

	return router;
}

export { createInstructorsRouter };
