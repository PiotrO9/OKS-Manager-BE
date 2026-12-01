import type { Request, Response } from 'express';
import { sendJsonSuccess } from '../lib/apiResponse';
import { requireUser } from '../lib/http/requireUser';
import {
	lessonRatingParamsSchema,
	practiceNoteBodySchema,
} from '../schemas/lesson.schemas';
import {
	getPracticeNote,
	putPracticeNote,
} from '../services/lesson/practiceNote';
import { parseRequestPart } from './requestParsing';

export async function getPracticeNoteHandler(req: Request, res: Response) {
	const { lessonId } = parseRequestPart(
		lessonRatingParamsSchema,
		req.params,
		'params',
	);
	res.set('Cache-Control', 'private, no-store');
	return sendJsonSuccess(
		res,
		await getPracticeNote(requireUser(req), lessonId),
		200,
	);
}

export async function putPracticeNoteHandler(req: Request, res: Response) {
	const { lessonId } = parseRequestPart(
		lessonRatingParamsSchema,
		req.params,
		'params',
	);
	const { text } = parseRequestPart(practiceNoteBodySchema, req.body, 'body');
	res.set('Cache-Control', 'private, no-store');
	return sendJsonSuccess(
		res,
		await putPracticeNote(requireUser(req), lessonId, text),
		200,
	);
}
