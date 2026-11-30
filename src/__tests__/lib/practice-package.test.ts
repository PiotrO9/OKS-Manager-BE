import { LessonStatus, type Prisma } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getCoursePracticePackageBalance } from '../../lib/lesson-scheduling';

const now = new Date('2026-11-29T12:00:00Z');
function lesson(status: LessonStatus, minutes: number, endsIn: number) {
	const endTime = new Date(now.getTime() + endsIn * 60_000);
	return {
		status,
		endTime,
		startTime: new Date(endTime.getTime() - minutes * 60_000),
	};
}

describe('practice package balance', () => {
	afterEach(() => vi.restoreAllMocks());

	it('counts an ongoing lesson once, and moves it to pending settlement at its exact end', async () => {
		vi.spyOn(Date, 'now').mockReturnValue(now.getTime());
		const findMany = vi
			.fn()
			.mockResolvedValue([
				lesson(LessonStatus.COMPLETED, 90, -180),
				lesson(LessonStatus.SCHEDULED, 45, 0),
				lesson(LessonStatus.SCHEDULED, 60, 1),
				lesson(LessonStatus.SCHEDULED, 45, 180),
			]);
		const db = {
			lesson: { findMany },
		} as unknown as Prisma.TransactionClient;
		await expect(
			getCoursePracticePackageBalance(
				db,
				'course',
				'student',
				3,
				'edited',
			),
		).resolves.toEqual({
			completedMinutes: 90,
			pendingSettlementMinutes: 45,
			scheduledMinutes: 105,
			bookedMinutes: 240,
			remainingMinutes: 0,
		});
		expect(findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					courseId: 'course',
					studentId: 'student',
					deletedAt: null,
					lessonType: 'PRACTICE',
					status: { not: 'CANCELLED' },
					id: { not: 'edited' },
				},
			}),
		);
	});
});
