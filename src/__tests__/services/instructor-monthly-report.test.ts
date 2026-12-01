import { describe, expect, it } from 'vitest';
import type { LessonStatus } from '@prisma/client';
import {
	buildReportEntries,
	reportCsv,
	reportMonthBounds,
} from '../../services/instructor/monthlyReport';
import { monthlyReportQuerySchema } from '../../schemas/monthlyReport.schemas';

const schoolId = 'c0ef248c-893e-4874-8e15-3273665088e6';
function lesson(id: string, status: LessonStatus, minutes: number) {
	const startTime = new Date('2026-11-03T07:00:00Z');
	return {
		id,
		startTime,
		endTime: new Date(startTime.getTime() + minutes * 60_000),
		status,
	};
}

describe('monthly practical lesson report', () => {
	it.each([
		['2026-03', '2026-02-28T23:00:00Z', '2026-03-31T22:00:00Z'],
		['2026-10', '2026-09-30T22:00:00Z', '2026-10-31T23:00:00Z'],
		['2026-12', '2026-11-30T23:00:00Z', '2026-12-31T23:00:00Z'],
		['2028-02', '2028-01-31T23:00:00Z', '2028-02-29T23:00:00Z'],
	])('uses Warsaw boundaries for %s', (month, start, end) => {
		expect(reportMonthBounds(month!)).toEqual({
			gte: new Date(start!),
			lt: new Date(end!),
		});
	});

	it('keeps elapsed scheduled lessons and cancellations separate from credited time', () => {
		const report = buildReportEntries([
			lesson('a', 'COMPLETED', 45),
			lesson('b', 'COMPLETED', 90),
			lesson('c', 'NO_SHOW', 60),
			lesson('d', 'CANCELLED', 60),
			lesson('e', 'SCHEDULED', 120),
		]);
		expect(report.summary).toEqual({
			completedMinutes: 135,
			noShowMinutes: 60,
			cancelledMinutes: 60,
			creditedMinutes: 195,
		});
		expect(
			report.rows.map((row) => [
				row.durationMinutes,
				row.creditedMinutes,
			]),
		).toEqual([
			[45, 45],
			[90, 90],
			[60, 60],
			[60, 0],
			[120, 0],
		]);
		const csv = reportCsv(report);
		expect(csv.startsWith('\uFEFFData;Początek;')).toBe(true);
		expect(csv).toContain('03.11.2026;08:00;09:00;Odwołana;60;0\r\n');
		expect(csv).toContain(
			'Zrealizowane;135\r\nNieobecności;60\r\nOdwołane;60\r\nZaliczono;195',
		);
	});

	it('returns a downloadable zero summary for an empty report', () => {
		const report = buildReportEntries([]);
		expect(report.rows).toHaveLength(0);
		expect(reportCsv(report)).toContain(
			'Zrealizowane;0\r\nNieobecności;0\r\nOdwołane;0\r\nZaliczono;0',
		);
	});

	it.each([
		{ month: '2026-13' },
		{ month: '0000-01' },
		{ schoolId: 'bad' },
		{ status: 'DONE' },
		{ format: 'csv' },
		{ format: 'pdf' },
	])('rejects invalid filters %j', (fields) => {
		expect(
			monthlyReportQuerySchema.safeParse({
				month: '2026-12',
				schoolId,
				...fields,
			}).success,
		).toBe(false);
	});
});
