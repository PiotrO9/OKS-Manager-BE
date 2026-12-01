import { CourseKind, CourseParticipantStatus, Role } from '@prisma/client';
import { AppError } from '../../lib/http/AppError';
import { getCoursePracticePackageBalance } from '../../lib/lesson-scheduling';
import { getPrisma } from '../../lib/prisma';
import { practicePlanningDuration } from '../schedule-validation/policy';
import { assertActorCanListStudentsForSchool } from './access';
import { resolveActiveStudentSchoolId } from './schoolResolver';

export async function getStudentPracticeSummary(
	actor: { id: string; role: Role },
	userId: string,
	courseId: string,
) {
	const db = getPrisma();
	const schoolId = await resolveActiveStudentSchoolId(userId, db);
	await assertActorCanListStudentsForSchool(
		actor.id,
		actor.role,
		schoolId,
		db,
	);
	const enrollment = await db.courseParticipant.findFirst({
		where: {
			courseId,
			student: {
				userId,
				user: { deletedAt: null },
				studentSchools: { some: { schoolId } },
			},
			course: { schoolId, deletedAt: null },
		},
		select: {
			status: true,
			studentId: true,
			student: { select: { user: { select: { isActive: true } } } },
			course: {
				select: {
					kind: true,
					totalHours: true,
					status: true,
					school: {
						select: {
							settings: {
								select: {
									slotDurationMinutes: true,
									practiceMinDurationMinutes: true,
									practiceMaxDurationMinutes: true,
								},
							},
						},
					},
				},
			},
		},
	});
	if (!enrollment) throw AppError.notFound('Student course not found');
	const { course } = enrollment;
	if (course.kind === CourseKind.THEORY_GROUP) {
		return {
			courseId,
			totalMinutes: null,
			completedMinutes: null,
			scheduledMinutes: null,
			pendingSettlementMinutes: null,
			noShowMinutes: null,
			remainingMinutes: null,
			planningDuration: null,
			canBook: false,
		};
	}
	const {
		completedMinutes,
		scheduledMinutes,
		pendingSettlementMinutes,
		noShowMinutes,
		remainingMinutes,
	} = await getCoursePracticePackageBalance(
		db,
		courseId,
		enrollment.studentId,
		course.totalHours,
	);
	return {
		courseId,
		totalMinutes: course.totalHours * 60,
		completedMinutes,
		scheduledMinutes,
		pendingSettlementMinutes,
		noShowMinutes,
		remainingMinutes,
		planningDuration: practicePlanningDuration(course.school.settings),
		canBook:
			course.status === 'active' &&
			enrollment.status === CourseParticipantStatus.ACTIVE &&
			enrollment.student.user.isActive &&
			remainingMinutes > 0,
	};
}
