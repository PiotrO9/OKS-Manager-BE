const HOUR_MS = 3_600_000;

export function maxStudentCancellationNoticeHours(start: Date, now: Date) {
	const remaining = start.getTime() - now.getTime();
	return remaining > 0
		? Math.min(2_147_483_647, Math.floor(remaining / HOUR_MS))
		: -1;
}

export function studentCancellationPolicy(
	start: Date,
	noticeHours: number,
	now: Date,
) {
	const deadline = new Date(start.getTime() - noticeHours * HOUR_MS);
	return {
		deadline: deadline.toISOString(),
		noticeHours,
		allowed: noticeHours <= maxStudentCancellationNoticeHours(start, now),
	};
}
