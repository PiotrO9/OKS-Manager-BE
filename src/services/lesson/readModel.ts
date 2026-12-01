import { Role } from '@prisma/client';
import { AppError } from '../../lib/http/AppError';
import { getPrisma } from '../../lib/prisma';
import { getPracticeLessonSettlement } from '../../lib/practice-lesson-settlement';
import { assertActorCanBookLessonForCourse } from './bookingRules';
import {
	mapLessonRowToDto,
	mapPersonToLessonDetailDto,
	mapVehicleToLessonDetailDto,
	type LessonWithDetailsDto,
} from './dtoMappers';

const prisma = getPrisma();

export async function getLessonStudentContact(
	actor: { id: string; role: Role },
	lessonId: string,
): Promise<{ phone: string | null }> {
	if (actor.role !== Role.INSTRUCTOR) throw AppError.forbidden('Forbidden');

	const lesson = await prisma.lesson.findFirst({
		where: {
			id: lessonId,
			deletedAt: null,
			lessonType: 'PRACTICE',
			status: 'SCHEDULED',
			instructorProfile: { userId: actor.id },
			course: {
				deletedAt: null,
				school: {
					deletedAt: null,
					instructorSchools: {
						some: { instructor: { userId: actor.id } },
					},
				},
			},
		},
		select: {
			studentProfile: { select: { user: { select: { phone: true } } } },
		},
	});
	if (!lesson) throw AppError.notFound('Lesson not found');

	return { phone: lesson.studentProfile.user.phone?.trim() || null };
}

export async function getLessonById(
	actor: { id: string; role: Role },
	lessonId: string,
): Promise<{ lesson: LessonWithDetailsDto }> {
	const existing = await prisma.lesson.findFirst({
		where: { id: lessonId, deletedAt: null },
		select: {
			id: true,
			courseId: true,
			studentId: true,
			instructorId: true,
			vehicleId: true,
			lessonType: true,
			startTime: true,
			endTime: true,
			status: true,
			createdAt: true,
			course: {
				select: {
					schoolId: true,
					courseType: {
						select: { id: true, code: true, name: true },
					},
					school: {
						select: {
							settings: {
								select: {
									bookingMaxDaysAhead: true,
									workingDaysMask: true,
								},
							},
						},
					},
					instructor: {
						select: {
							id: true,
							user: {
								select: { firstName: true, lastName: true },
							},
						},
					},
				},
			},
			vehicle: {
				select: {
					id: true,
					schoolId: true,
					name: true,
					registrationNumber: true,
					inspectionDate: true,
					insuranceDate: true,
					brand: true,
					model: true,
					photoUrl: true,
					modelYear: true,
					mileageKm: true,
					note: true,
					supportedCourseTypes: {
						select: { id: true, code: true, name: true },
					},
					isActive: true,
					createdAt: true,
				},
			},
			instructorProfile: {
				select: {
					id: true,
					userId: true,
					user: {
						select: {
							firstName: true,
							lastName: true,
							email: true,
							phone: true,
							profile: { select: { avatarUrl: true } },
						},
					},
				},
			},
			studentProfile: {
				select: {
					id: true,
					userId: true,
					user: {
						select: {
							firstName: true,
							lastName: true,
							email: true,
							phone: true,
							profile: { select: { avatarUrl: true } },
						},
					},
				},
			},
		},
	});

	if (!existing) {
		throw AppError.notFound('Lesson not found');
	}

	await assertActorCanBookLessonForCourse(actor, existing.course.schoolId);

	const base = mapLessonRowToDto(existing);
	return {
		lesson: {
			id: base.id,
			courseId: base.courseId,
			schoolId: existing.course.schoolId,
			courseType: existing.course.courseType,
			lessonType: base.lessonType,
			startTime: base.startTime,
			endTime: base.endTime,
			status: base.status,
			...(existing.lessonType === 'PRACTICE' && {
				settlement: getPracticeLessonSettlement(existing),
			}),
			createdAt: base.createdAt,
			instructor: mapPersonToLessonDetailDto(existing.instructorProfile),
			student: mapPersonToLessonDetailDto(existing.studentProfile),
			vehicle: existing.vehicle
				? mapVehicleToLessonDetailDto(existing.vehicle)
				: null,
			assignedCourseInstructor: existing.course.instructor
				? {
						id: existing.course.instructor.id,
						name: `${existing.course.instructor.user.firstName} ${existing.course.instructor.user.lastName}`.trim(),
					}
				: null,
			bookingMaxDaysAhead:
				existing.course.school.settings?.bookingMaxDaysAhead ?? 30,
			schoolWorkingDaysMask:
				existing.course.school.settings?.workingDaysMask || 62,
		},
	};
}
