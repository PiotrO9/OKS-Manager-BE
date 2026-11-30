import { describe, it, expect } from 'vitest';
import { studentCancellationPolicy } from '../../services/lesson/studentCancellationPolicy';

describe('student cancellation deadline', () => {
	it.each([
		['2026-12-02T15:00:00Z', '2026-12-01T15:00:00Z'],
		['2027-03-28T14:00:00Z', '2027-03-27T14:00:00Z'],
		['2027-10-31T15:00:00Z', '2027-10-30T15:00:00Z'],
	])(
		'counts 24 elapsed hours for %s and includes the exact deadline',
		(start, deadline) => {
			const check = (ms: number) =>
				studentCancellationPolicy(
					new Date(start),
					24,
					new Date(Date.parse(deadline) + ms),
				);
			expect(check(-1).allowed).toBe(true);
			expect(check(0)).toEqual({
				allowed: true,
				noticeHours: 24,
				deadline: new Date(deadline).toISOString(),
			});
			expect(check(1).allowed).toBe(false);
			expect(check(1000).allowed).toBe(false);
		},
	);
	it('requires a future start for the default rule', () => {
		const start = new Date('2027-06-04T08:00Z');
		expect(
			studentCancellationPolicy(start, 0, new Date(+start - 1)).allowed,
		).toBe(true);
		expect(studentCancellationPolicy(start, 0, start).allowed).toBe(false);
	});
});
