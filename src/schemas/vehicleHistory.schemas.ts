import { z } from 'zod';
import { uuidSchema } from '../lib/validation/uuidCore';

const calendarDate = z.iso
	.date()
	.refine((date) => !date.startsWith('0000-'), 'Invalid calendar date');
const metadata = {
	clientRequestId: uuidSchema,
	note: z.string().trim().max(500).nullish(),
};
const renewalFields = {
	type: z.enum(['INSPECTION', 'INSURANCE_RENEWAL']),
	eventDate: calendarDate,
	validUntil: calendarDate,
};
function validDocumentDates(document: {
	validUntil: string;
	eventDate: string;
}) {
	return document.validUntil >= document.eventDate;
}
export const historyListQuerySchema = z.strictObject({
	cursor: uuidSchema.optional(),
});
export const historyPreviewSchema = z
	.strictObject(renewalFields)
	.refine(validDocumentDates, {
		message: 'Validity ends before the event date',
		path: ['validUntil'],
	});
export const historyCreateSchema = z.union([
	z
		.strictObject({
			...renewalFields,
			...metadata,
			documentVersion: z.string().regex(/^[0-9a-f]{64}$/),
			applyToDocument: z.boolean().optional(),
		})
		.refine(validDocumentDates, {
			path: ['validUntil'],
			message: 'Validity ends before the event date',
		}),
	z.strictObject({
		type: z.enum(['REPAIR', 'TIRE_CHANGE']),
		eventDate: calendarDate,
		...metadata,
	}),
]);
export type HistoryCreateInput = z.infer<typeof historyCreateSchema>;
export type HistoryPreviewInput = z.infer<typeof historyPreviewSchema>;
