import { Request, Response } from 'express';
import { sendJsonSuccess } from '../lib/apiResponse';
import { requireUser } from '../lib/http/requireUser';
import { lessonIdParamsSchema } from '../lib/validation/uuid';
import {
	lessonRatingParamsSchema,
	cancelOwnLessonBodySchema,
	expectedLessonTimeSchema,
	lessonInstructorOptionsQuerySchema,
	lessonBookingOptionsQuerySchema,
	parseBookLessonBody,
	parseBookOwnLessonBody,
	parseCreateLessonRatingBody,
	parsePatchLessonBody,
	type UpdateLessonBody,
} from '../schemas/lesson.schemas';
import {
	createLessonRating,
	getLessonRatingForStudent,
} from '../services/lesson-rating.service';
import {
	bookLesson,
	bookOwnLesson,
	cancelLesson,
	cancelOwnLesson,
	getLessonById,
	getLessonStudentContact,
	updateLesson,
} from '../services/lesson.service';
import { parseBodyWithParser, parseRequestPart } from './requestParsing';
import { getLessonInstructorOptions } from '../services/lesson/instructorOptions';
import { getLessonBookingOptions } from '../services/lesson/bookingOptions';
import { confirmLessonNoShow } from '../services/lesson/confirmNoShow';

export async function confirmLessonNoShowHandler(req: Request, res: Response) {
	const actor = requireUser(req);
	const { lessonId } = parseRequestPart(
		lessonRatingParamsSchema,
		req.params,
		'params',
	);
	const expected = parseRequestPart(
		expectedLessonTimeSchema,
		req.body,
		'body',
	);
	return sendJsonSuccess(
		res,
		await confirmLessonNoShow(actor, lessonId, expected),
		200,
	);
}

async function getLessonBookingOptionsHandler(req: Request, res: Response) {
	const user = requireUser(req);
	const query = parseRequestPart(
		lessonBookingOptionsQuerySchema,
		req.query,
		'query',
	);
	const data = await getLessonBookingOptions(user, query);
	return sendJsonSuccess(res, data, 200);
}

async function getLessonHandler(req: Request, res: Response) {
	const user = requireUser(req);
	const params = parseRequestPart(lessonIdParamsSchema, req.params, 'params');

	const data = await getLessonById(user, params.id);
	return sendJsonSuccess(res, data, 200);
}

async function getLessonStudentContactHandler(req: Request, res: Response) {
	const user = requireUser(req);
	const params = parseRequestPart(lessonIdParamsSchema, req.params, 'params');
	const data = await getLessonStudentContact(user, params.id);
	res.set('Cache-Control', 'private, no-store');
	return sendJsonSuccess(res, data, 200);
}

async function getLessonInstructorOptionsHandler(req: Request, res: Response) {
	const user = requireUser(req);
	const params = parseRequestPart(lessonIdParamsSchema, req.params, 'params');
	const query = parseRequestPart(
		lessonInstructorOptionsQuerySchema,
		req.query,
		'query',
	);
	const data = await getLessonInstructorOptions(user, params.id, query);
	return sendJsonSuccess(res, data, 200);
}

async function postLessonHandler(req: Request, res: Response) {
	const user = requireUser(req);
	const body = parseBodyWithParser(parseBookLessonBody, req.body);

	const data = await bookLesson(user, body);
	return sendJsonSuccess(res, data, 201);
}

async function postOwnLessonHandler(req: Request, res: Response) {
	const user = requireUser(req);
	const body = parseBodyWithParser(parseBookOwnLessonBody, req.body);

	const data = await bookOwnLesson(user, body);
	return sendJsonSuccess(res, data, 201);
}

async function cancelOwnLessonHandler(req: Request, res: Response) {
	const user = requireUser(req);
	const params = parseRequestPart(
		lessonRatingParamsSchema,
		req.params,
		'params',
	);

	const body = parseRequestPart(cancelOwnLessonBodySchema, req.body, 'body');
	const data = await cancelOwnLesson(user, params.lessonId, body);
	return sendJsonSuccess(res, data, 200);
}

async function postLessonRatingHandler(req: Request, res: Response) {
	const user = requireUser(req);
	const params = parseRequestPart(
		lessonRatingParamsSchema,
		req.params,
		'params',
	);
	const body = parseBodyWithParser(parseCreateLessonRatingBody, req.body);

	const data = await createLessonRating(user, params.lessonId, body);
	return sendJsonSuccess(res, data, 201);
}

async function getLessonRatingHandler(req: Request, res: Response) {
	const user = requireUser(req);
	const params = parseRequestPart(
		lessonRatingParamsSchema,
		req.params,
		'params',
	);

	const data = await getLessonRatingForStudent(user, params.lessonId);
	return sendJsonSuccess(res, data, 200);
}

async function patchLessonHandler(req: Request, res: Response) {
	const user = requireUser(req);
	const params = parseRequestPart(lessonIdParamsSchema, req.params, 'params');
	const patchBody = parseBodyWithParser(parsePatchLessonBody, req.body);

	if ('status' in patchBody && patchBody.status === 'CANCELLED') {
		const data = await cancelLesson(user, params.id);
		return sendJsonSuccess(res, data, 200);
	}

	const data = await updateLesson(
		user,
		params.id,
		patchBody as UpdateLessonBody,
	);
	return sendJsonSuccess(res, data, 200);
}

export {
	getLessonStudentContactHandler,
	getLessonBookingOptionsHandler,
	getLessonInstructorOptionsHandler,
	cancelOwnLessonHandler,
	getLessonHandler,
	getLessonRatingHandler,
	patchLessonHandler,
	postLessonHandler,
	postOwnLessonHandler,
	postLessonRatingHandler,
};
