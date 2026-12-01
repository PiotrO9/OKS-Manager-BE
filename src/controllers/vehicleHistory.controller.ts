import type { Request, Response } from 'express';
import { sendJsonSuccess } from '../lib/apiResponse';
import { requireUser } from '../lib/http/requireUser';
import { vehicleIdParamsSchema } from '../schemas/vehicle.schemas';
import {
	historyListQuerySchema,
	historyPreviewSchema,
	historyCreateSchema,
} from '../schemas/vehicleHistory.schemas';
import {
	listVehicleHistory,
	previewVehicleHistory,
	createVehicleHistory,
} from '../services/vehicle/history';
import { parseRequestPart } from './requestParsing';

function context(req: Request) {
	return {
		userId: requireUser(req).id,
		vehicleId: parseRequestPart(vehicleIdParamsSchema, req.params, 'params')
			.id,
	};
}

export async function listHistory(req: Request, res: Response) {
	const { userId, vehicleId } = context(req);
	const { cursor } = parseRequestPart(
		historyListQuerySchema,
		req.query,
		'query',
	);
	return sendJsonSuccess(
		res,
		await listVehicleHistory(userId, vehicleId, cursor),
	);
}
export async function previewHistory(req: Request, res: Response) {
	const { userId, vehicleId } = context(req);
	const input = parseRequestPart(historyPreviewSchema, req.body, 'body');
	return sendJsonSuccess(
		res,
		await previewVehicleHistory(userId, vehicleId, input),
	);
}
export async function addHistory(req: Request, res: Response) {
	const { userId, vehicleId } = context(req);
	const input = parseRequestPart(historyCreateSchema, req.body, 'body');
	const { status, data } = await createVehicleHistory(
		userId,
		vehicleId,
		input,
	);
	return sendJsonSuccess(res, data, status);
}
