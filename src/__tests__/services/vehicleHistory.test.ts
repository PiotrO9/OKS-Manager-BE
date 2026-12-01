import { describe, expect, it } from 'vitest';
import { previewEffect } from '../../services/vehicle/history';
import {
	historyCreateSchema,
	historyPreviewSchema,
} from '../../schemas/vehicleHistory.schemas';

const type = 'INSPECTION' as const;
const eventDate = '2026-06-15';
const validUntil = '2027-06-15';
const clientRequestId = 'fa8aa6fc-b101-47e1-a6eb-518577d8ee71';
const document = { type, eventDate, validUntil };
describe('vehicle document chronology', () => {
	it.each([
		[null, null, 'UPDATE'],
		[null, '2027-06-16', 'CHOICE'],
		[null, validUntil, 'UPDATE'],
		['2026-06-16', null, 'ARCHIVE'],
		['2026-06-16', '2027-06-14', 'ARCHIVE'],
		[eventDate, validUntil, 'ARCHIVE'],
		[eventDate, null, 'CHOICE'],
		[eventDate, '2028-01-01', 'CHOICE'],
		['2026-06-14', '2028-01-01', 'UPDATE'],
	] as const)(
		'last event %s and card expiry %s yield %s',
		(last, current, effect) => {
			expect(previewEffect(document, last, current)).toBe(effect);
		},
	);
});
describe('vehicle history inputs', () => {
	it.each(['2026-02-29', '2026-00-15', '0000-02-01', '2026-01-01T22:00:00Z'])(
		'rejects invalid date-only input %s',
		(date) => {
			expect(
				historyPreviewSchema.safeParse({ ...document, eventDate: date })
					.success,
			).toBe(false);
		},
	);
	it('accepts a leap-day event and same-day expiry', () => {
		expect(
			historyPreviewSchema.safeParse({
				...document,
				eventDate: '2028-02-29',
				validUntil: '2028-02-29',
			}).success,
		).toBe(true);
	});
	it('rejects validity ending before the event', () => {
		expect(
			historyPreviewSchema.safeParse({
				...document,
				validUntil: '2026-06-14',
			}).success,
		).toBe(false);
	});
	it('requires an observed version for document writes', () => {
		expect(
			historyCreateSchema.safeParse({ ...document, clientRequestId })
				.success,
		).toBe(false);
	});
	it.each(['REPAIR', 'TIRE_CHANGE'])(
		'rejects document fields on %s',
		(type) => {
			expect(
				historyCreateSchema.safeParse({
					...document,
					type,
					clientRequestId,
				}).success,
			).toBe(false);
			expect(
				historyCreateSchema.safeParse({
					type,
					eventDate,
					clientRequestId,
				}).success,
			).toBe(true);
		},
	);
});
