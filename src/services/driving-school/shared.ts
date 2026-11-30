import type { CourseKind, CourseType } from '@prisma/client';

export const settingsIncludeOffered = {
	select: {
		enabledCourseKinds: true,
		studentCancellationNoticeHours: true,
		offeredCourseTypes: { select: { id: true, code: true, name: true } },
	},
} as const;

type OfferedCourseType = Pick<CourseType, 'id' | 'code' | 'name'>;
type SchoolSettingsProjection = {
	enabledCourseKinds: CourseKind[];
	studentCancellationNoticeHours: number;
	offeredCourseTypes: OfferedCourseType[];
} | null;

export function mapSchoolWithOfferedSettings<
	TSchool extends { settings: SchoolSettingsProjection },
>(school: TSchool) {
	const { settings, ...rest } = school;

	return {
		...rest,
		enabledCourseKinds: settings?.enabledCourseKinds ?? [],
		studentCancellationNoticeHours:
			settings?.studentCancellationNoticeHours ?? 0,
		offeredCourseTypes: settings?.offeredCourseTypes ?? [],
	};
}
