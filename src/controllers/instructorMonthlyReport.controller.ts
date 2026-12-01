import type { Request, Response } from 'express';
import { sendJsonSuccess } from '../lib/apiResponse';
import { requireUser } from '../lib/http/requireUser';
import {
	monthlyReportParamsSchema,
	monthlyReportQuerySchema,
} from '../schemas/monthlyReport.schemas';
import {
	readMonthlyReport,
	reportCsv,
} from '../services/instructor/monthlyReport';
import { parseRequestPart } from './requestParsing';

export async function getInstructorMonthlyReport(req: Request, res: Response) {
	const actor = requireUser(req);
	const query = parseRequestPart(
		monthlyReportQuerySchema,
		req.query,
		'query',
	);
	const instructorId =
		req.params.instructorId === undefined
			? undefined
			: parseRequestPart(monthlyReportParamsSchema, req.params, 'params')
					.instructorId;
	res.set('Cache-Control', 'private, no-store');
	const report = await readMonthlyReport(actor, instructorId, query);
	if (query.format === 'csv') {
		return res
			.attachment(
				`rozliczenie-${report.instructorId}-${report.month}.csv`,
			)
			.type('text/csv; charset=utf-8')
			.send(reportCsv(report));
	}
	return sendJsonSuccess(res, report);
}
