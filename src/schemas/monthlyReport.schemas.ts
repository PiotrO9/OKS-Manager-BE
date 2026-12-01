import { z } from 'zod';
import { uuidSchema } from '../lib/validation/uuidCore';

export const reportStatusSchema = z.enum([
	'COMPLETED',
	'NO_SHOW',
	'CANCELLED',
	'SCHEDULED',
]);
export const monthlyReportParamsSchema = z.object({ instructorId: uuidSchema });
export const monthlyReportQuerySchema = z
	.object({
		schoolId: uuidSchema,
		month: z
			.string()
			.regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/, 'Invalid report month'),
		status: reportStatusSchema.optional(),
		format: z.enum(['json', 'csv']).optional(),
		reportVersion: z
			.string()
			.regex(/^[a-f0-9]{64}$/)
			.optional(),
	})
	.strict()
	.refine((query) => query.format !== 'csv' || !!query.reportVersion, {
		message: 'A report version is required for CSV export',
	});

export type MonthlyReportQuery = z.infer<typeof monthlyReportQuerySchema>;
