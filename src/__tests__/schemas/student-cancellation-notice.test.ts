import { describe, expect, it } from 'vitest';
import { updateDrivingSchoolBodySchema } from '../../schemas/drivingSchoolWrite.schemas';

describe('school cancellation notice', () => {
	it.each([0, 1, 24, 2147483647])(
		'accepts a notice-only PATCH of %d hours',
		(hours) => {
			const patch = { studentCancellationNoticeHours: hours };
			expect(updateDrivingSchoolBodySchema.parse(patch)).toEqual(patch);
		},
	);
	it.each([-1, 0.5, 2147483648, '24', null])(
		'rejects invalid notice %s',
		(value) => {
			expect(
				updateDrivingSchoolBodySchema.safeParse({
					studentCancellationNoticeHours: value,
				}).success,
			).toBe(false);
		},
	);
	it('preserves the notice when another field is updated', () => {
		expect(updateDrivingSchoolBodySchema.parse({ city: 'Gdańsk' })).toEqual(
			{ city: 'Gdańsk' },
		);
	});
});
