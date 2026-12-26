import express from 'express';
import { patchLessonHandler } from '../../controllers/lesson.controller';
import { postScheduleAvailabilityOptionsHandler } from '../../controllers/schedule.controller';
import { listStudentInstructorEvents } from '../../services/students/events';
import { getSchoolSchedule } from '../../services/schedule/school';
import {
	getMySchedule,
	getScheduleForTarget,
} from '../../services/schedule/queries';
import {
	cancelLesson,
	cancelOwnLesson,
} from '../../services/lesson/cancelLessons';
import { updateDrivingSchoolForOwner } from '../../services/driving-school/commands';
import {
	CourseKind,
	EventStatus,
	EventType,
	LessonStatus,
	LessonType,
	Role,
	VehicleAvailabilityStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrisma } from '../../lib/prisma';
import {
	polishLocalDateTimeToDate,
	polishTodayYyyymmdd,
} from '../../lib/polishScheduleTime';
import { getStudentPracticeSummary } from '../../services/students/practiceSummary';
import { confirmLessonNoShow } from '../../services/lesson/confirmNoShow';
import { getLessonById } from '../../services/lesson/readModel';
import { listCoursesForCurrentUser } from '../../services/course/queries';
import { listSchoolAvailabilitySlots } from '../../services/school-availability/queries';
import { schoolAvailabilitySlotsQuerySchema } from '../../schemas/school-availability.schemas';
import {
	createInstructorEvent,
	updateInstructorEvent,
} from '../../services/event/writeModel';
import { replaceEventStudents } from '../../services/event/participants';
import { bookLesson, bookOwnLesson } from '../../services/lesson/bookingRules';
import { updateLesson } from '../../services/lesson/writeModel';
import { getLessonInstructorOptions } from '../../services/lesson/instructorOptions';
import { checkScheduleAvailability } from '../../services/schedule-validation/check';
import { getScheduleAvailabilityOptions } from '../../services/schedule-validation/options';

const prisma = getPrisma();
const suffix = randomUUID();
const ids = {
	managerUserId: randomUUID(),
	instructorUserId: randomUUID(),
	secondInstructorUserId: randomUUID(),
	studentUserId: randomUUID(),
	secondStudentUserId: randomUUID(),
	thirdStudentUserId: randomUUID(),
	foreignManagerUserId: randomUUID(),
	foreignInstructorUserId: randomUUID(),
	foreignStudentUserId: randomUUID(),
	instructorId: randomUUID(),
	secondInstructorId: randomUUID(),
	studentId: randomUUID(),
	secondStudentId: randomUUID(),
	thirdStudentId: randomUUID(),
	foreignInstructorId: randomUUID(),
	foreignStudentId: randomUUID(),
	schoolId: randomUUID(),
	foreignSchoolId: randomUUID(),
	courseTypeId: randomUUID(),
	courseId: randomUUID(),
	vehicleId: randomUUID(),
	secondVehicleId: randomUUID(),
	foreignVehicleId: randomUUID(),
};
const actor = { id: ids.managerUserId, role: Role.MANAGER };
const testDate = addDays(polishTodayYyyymmdd(), 2);
const raceDate = addDays(testDate, 1);
const earlyCheckDate = addDays(testDate, 2);

function addDays(date: string, days: number): string {
	const value = new Date(`${date}T12:00:00.000Z`);
	value.setUTCDate(value.getUTCDate() + days);
	return value.toISOString().slice(0, 10);
}

function instant(time: string, date = testDate): Date {
	return polishLocalDateTimeToDate(date, time);
}

function iso(time: string, date = testDate): string {
	return instant(time, date).toISOString();
}

function lessonPayload(
	startTime: string,
	endTime: string,
	overrides: Partial<{
		studentId: string;
		instructorId: string;
		vehicleId: string;
		date: string;
	}> = {},
) {
	return {
		courseId: ids.courseId,
		studentId: overrides.studentId ?? ids.studentUserId,
		instructorId: overrides.instructorId ?? ids.instructorId,
		startTime: iso(startTime, overrides.date),
		endTime: iso(endTime, overrides.date),
		lessonType: LessonType.PRACTICE,
		vehicleId: overrides.vehicleId ?? ids.vehicleId,
	};
}

function eventPayload(
	startTime: string,
	endTime: string,
	overrides: Partial<{
		instructorId: string;
		vehicleId: string;
		type: EventType;
		date: string;
	}> = {},
) {
	const type = overrides.type ?? EventType.DRIVE;
	return {
		instructorId: overrides.instructorId ?? ids.instructorId,
		type,
		startTime: iso(startTime, overrides.date),
		endTime: iso(endTime, overrides.date),
		...(type === EventType.DRIVE
			? { vehicleId: overrides.vehicleId ?? ids.vehicleId }
			: {}),
	};
}

describe('schedule write hardening with PostgreSQL', () => {
	beforeAll(async () => {
		await prisma.user.createMany({
			data: [
				{
					id: ids.managerUserId,
					firstName: 'Hardening',
					lastName: 'Manager',
					email: `hardening-manager-${suffix}@example.test`,
					role: Role.MANAGER,
				},
				{
					id: ids.instructorUserId,
					firstName: 'First',
					lastName: 'Instructor',
					email: `hardening-instructor-1-${suffix}@example.test`,
					role: Role.INSTRUCTOR,
				},
				{
					id: ids.secondInstructorUserId,
					firstName: 'Second',
					lastName: 'Instructor',
					email: `hardening-instructor-2-${suffix}@example.test`,
					role: Role.INSTRUCTOR,
				},
				{
					id: ids.studentUserId,
					firstName: 'First',
					lastName: 'Student',
					email: `hardening-student-1-${suffix}@example.test`,
					role: Role.STUDENT,
				},
				{
					id: ids.secondStudentUserId,
					firstName: 'Second',
					lastName: 'Student',
					email: `hardening-student-2-${suffix}@example.test`,
					role: Role.STUDENT,
				},
				{
					id: ids.thirdStudentUserId,
					firstName: 'Third',
					lastName: 'Student',
					email: `hardening-student-3-${suffix}@example.test`,
					role: Role.STUDENT,
				},
				{
					id: ids.foreignManagerUserId,
					firstName: 'Foreign',
					lastName: 'Manager',
					email: `hardening-foreign-manager-${suffix}@example.test`,
					role: Role.MANAGER,
				},
				{
					id: ids.foreignInstructorUserId,
					firstName: 'Foreign',
					lastName: 'Instructor',
					email: `hardening-foreign-instructor-${suffix}@example.test`,
					role: Role.INSTRUCTOR,
				},
				{
					id: ids.foreignStudentUserId,
					firstName: 'Foreign',
					lastName: 'Student',
					email: `hardening-foreign-student-${suffix}@example.test`,
					role: Role.STUDENT,
				},
			],
		});
		await prisma.drivingSchool.createMany({
			data: [
				{
					id: ids.schoolId,
					name: `Hardening school ${suffix}`,
					ownerId: ids.managerUserId,
				},
				{
					id: ids.foreignSchoolId,
					name: `Foreign hardening school ${suffix}`,
					ownerId: ids.foreignManagerUserId,
				},
			],
		});
		await prisma.schoolSettings.create({
			data: {
				schoolId: ids.schoolId,
				practiceMinDurationMinutes: 60,
				practiceMaxDurationMinutes: 120,
				theoryMinDurationMinutes: 45,
				theoryMaxDurationMinutes: 90,
				bookingMaxDaysAhead: 30,
				workingDaysMask: 127,
			},
		});
		await prisma.courseType.create({
			data: {
				id: ids.courseTypeId,
				code: `HARD-${suffix}`,
				name: `Hardening type ${suffix}`,
			},
		});
		await prisma.instructorProfile.createMany({
			data: [
				{
					id: ids.instructorId,
					userId: ids.instructorUserId,
					licenseNumber: `HARD-1-${suffix}`,
				},
				{
					id: ids.secondInstructorId,
					userId: ids.secondInstructorUserId,
					licenseNumber: `HARD-2-${suffix}`,
				},
				{
					id: ids.foreignInstructorId,
					userId: ids.foreignInstructorUserId,
					licenseNumber: `HARD-FOREIGN-${suffix}`,
				},
			],
		});
		await prisma.instructorProfile.update({
			where: { id: ids.instructorId },
			data: {
				qualifiedCourseTypes: { connect: { id: ids.courseTypeId } },
			},
		});
		await prisma.instructorProfile.update({
			where: { id: ids.secondInstructorId },
			data: {
				qualifiedCourseTypes: { connect: { id: ids.courseTypeId } },
			},
		});
		await prisma.studentProfile.createMany({
			data: [
				{ id: ids.studentId, userId: ids.studentUserId },
				{ id: ids.secondStudentId, userId: ids.secondStudentUserId },
				{ id: ids.thirdStudentId, userId: ids.thirdStudentUserId },
				{ id: ids.foreignStudentId, userId: ids.foreignStudentUserId },
			],
		});
		await prisma.instructorSchool.createMany({
			data: [
				{ instructorId: ids.instructorId, schoolId: ids.schoolId },
				{
					instructorId: ids.secondInstructorId,
					schoolId: ids.schoolId,
				},
				{
					instructorId: ids.foreignInstructorId,
					schoolId: ids.foreignSchoolId,
				},
			],
		});
		await prisma.studentSchool.createMany({
			data: [
				{ studentId: ids.studentId, schoolId: ids.schoolId },
				{ studentId: ids.secondStudentId, schoolId: ids.schoolId },
				{ studentId: ids.thirdStudentId, schoolId: ids.schoolId },
				{
					studentId: ids.foreignStudentId,
					schoolId: ids.foreignSchoolId,
				},
			],
		});
		await prisma.instructorWorkingHoursDefault.createMany({
			data: [
				ids.instructorId,
				ids.secondInstructorId,
				ids.foreignInstructorId,
			].flatMap((instructorId) =>
				Array.from({ length: 7 }, (_, dayOfWeek) => ({
					instructorId,
					dayOfWeek,
					startTime: new Date('1970-01-01T06:00:00.000Z'),
					endTime: new Date('1970-01-01T22:00:00.000Z'),
				})),
			),
		});
		await prisma.vehicle.createMany({
			data: [
				{
					id: ids.vehicleId,
					schoolId: ids.schoolId,
					name: 'Hardening vehicle 1',
					registrationNumber: `HARD-1-${suffix}`,
				},
				{
					id: ids.secondVehicleId,
					schoolId: ids.schoolId,
					name: 'Hardening vehicle 2',
					registrationNumber: `HARD-2-${suffix}`,
				},
				{
					id: ids.foreignVehicleId,
					schoolId: ids.foreignSchoolId,
					name: 'Foreign hardening vehicle',
					registrationNumber: `HARD-F-${suffix}`,
				},
			],
		});
		for (const id of [
			ids.vehicleId,
			ids.secondVehicleId,
			ids.foreignVehicleId,
		]) {
			await prisma.vehicle.update({
				where: { id },
				data: {
					supportedCourseTypes: { connect: { id: ids.courseTypeId } },
				},
			});
		}
		await prisma.course.create({
			data: {
				id: ids.courseId,
				schoolId: ids.schoolId,
				name: `Hardening course ${suffix}`,
				category: 'B',
				courseTypeId: ids.courseTypeId,
				kind: CourseKind.PRACTICAL,
				totalHours: 30,
			},
		});
		await prisma.courseParticipant.createMany({
			data: [
				{ courseId: ids.courseId, studentId: ids.studentId },
				{ courseId: ids.courseId, studentId: ids.secondStudentId },
				{ courseId: ids.courseId, studentId: ids.thirdStudentId },
			],
		});
	});

	afterAll(async () => {
		await prisma.eventParticipant.deleteMany({
			where: {
				event: {
					schoolId: { in: [ids.schoolId, ids.foreignSchoolId] },
				},
			},
		});
		await prisma.lesson.deleteMany({ where: { courseId: ids.courseId } });
		await prisma.instructorEvent.deleteMany({
			where: { schoolId: ids.schoolId },
		});
		await prisma.courseParticipant.deleteMany({
			where: { courseId: ids.courseId },
		});
		await prisma.course.deleteMany({ where: { id: ids.courseId } });
		await prisma.vehicle.deleteMany({
			where: { schoolId: { in: [ids.schoolId, ids.foreignSchoolId] } },
		});
		await prisma.instructorWorkingHoursDefault.deleteMany({
			where: {
				instructorId: {
					in: [
						ids.instructorId,
						ids.secondInstructorId,
						ids.foreignInstructorId,
					],
				},
			},
		});
		await prisma.studentSchool.deleteMany({
			where: {
				schoolId: { in: [ids.schoolId, ids.foreignSchoolId] },
			},
		});
		await prisma.instructorSchool.deleteMany({
			where: {
				schoolId: { in: [ids.schoolId, ids.foreignSchoolId] },
			},
		});
		await prisma.studentProfile.deleteMany({
			where: {
				id: {
					in: [
						ids.studentId,
						ids.secondStudentId,
						ids.thirdStudentId,
						ids.foreignStudentId,
					],
				},
			},
		});
		await prisma.instructorProfile.deleteMany({
			where: {
				id: {
					in: [
						ids.instructorId,
						ids.secondInstructorId,
						ids.foreignInstructorId,
					],
				},
			},
		});
		await prisma.schoolSettings.deleteMany({
			where: { schoolId: ids.schoolId },
		});
		await prisma.drivingSchool.deleteMany({
			where: { id: { in: [ids.schoolId, ids.foreignSchoolId] } },
		});
		await prisma.courseType.deleteMany({ where: { id: ids.courseTypeId } });
		await prisma.user.deleteMany({
			where: {
				id: {
					in: [
						ids.managerUserId,
						ids.instructorUserId,
						ids.secondInstructorUserId,
						ids.studentUserId,
						ids.secondStudentUserId,
						ids.thirdStudentUserId,
						ids.foreignManagerUserId,
						ids.foreignInstructorUserId,
						ids.foreignStudentUserId,
					],
				},
			},
		});
		await prisma.$disconnect();
	});

	it('groups school lessons and events once, preserving absent and empty instructors', async () => {
		const day = addDays(testDate, 30);
		const q = { schoolId: ids.schoolId, dateFrom: day, dateTo: day };
		const leave = await prisma.instructorLeave.create({
			data: {
				instructorId: ids.secondInstructorId,
				startDate: new Date(day),
				endDate: new Date(day),
			},
		});
		try {
			const lesson = await prisma.lesson.create({
				data: {
					instructorId: ids.instructorId,
					vehicleId: ids.vehicleId,
					studentId: ids.studentId,
					courseId: ids.courseId,
					lessonType: LessonType.PRACTICE,
					startTime: instant('08:00', day),
					endTime: instant('09:00', day),
				},
			});
			const event = await prisma.instructorEvent.create({
				data: {
					instructorId: ids.instructorId,
					schoolId: ids.schoolId,
					type: EventType.THEORY,
					startTime: instant('09:00', day),
					endTime: instant('11:00', day),
				},
			});
			await prisma.instructorEvent.create({
				data: {
					instructorId: ids.foreignInstructorId,
					schoolId: ids.foreignSchoolId,
					type: EventType.THEORY,
					startTime: instant('09:00', day),
					endTime: instant('11:00', day),
				},
			});
			const result = await getSchoolSchedule(actor, q);
			expect(result.items.map((row) => row.id)).toEqual([
				lesson.id,
				event.id,
			]);
			expect(result.instructors).toHaveLength(2);
			expect(result.instructors[0]).not.toHaveProperty('userId');
			const detailed = await getSchoolSchedule(actor, {
				...q,
				includeInstructorDetails: 'true',
			});
			expect(
				detailed.instructors.find((i) => i.id === ids.instructorId),
			).toMatchObject({ userId: ids.instructorUserId, avatarUrl: null });
			const secondSchool = await getSchoolSchedule(
				{ id: ids.foreignManagerUserId, role: Role.MANAGER },
				{
					...q,
					schoolId: ids.foreignSchoolId,
					includeInstructorDetails: 'true',
				},
			);
			expect(secondSchool.instructors.map((i) => i.userId)).toEqual([
				ids.foreignInstructorUserId,
			]);
			expect(secondSchool.items.map((i) => i.instructor?.id)).toEqual([
				ids.foreignInstructorId,
			]);
			expect(
				result.instructors.find(
					(row) => row.id === ids.secondInstructorId,
				)?.absence,
			).toBe('leave');
			expect(
				result.instructors.find(
					(row) => row.id === ids.foreignInstructorId,
				)?.absence,
			).toBeUndefined();
			expect(result.failedInstructorIds).toEqual([]);
			await expect(
				getSchoolSchedule(actor, {
					...q,
					schoolId: ids.foreignSchoolId,
				}),
			).rejects.toThrow('Forbidden');
			const otherDay = addDays(day, 1);
			expect(
				(
					await getSchoolSchedule(actor, {
						...q,
						dateFrom: otherDay,
						dateTo: otherDay,
					})
				).items,
			).toEqual([]);
		} finally {
			await prisma.instructorLeave.delete({ where: { id: leave.id } });
			await prisma.lesson.deleteMany({
				where: {
					courseId: ids.courseId,
					startTime: instant('08:00', day),
				},
			});
			await prisma.instructorEvent.deleteMany({
				where: {
					instructorId: {
						in: [ids.instructorId, ids.foreignInstructorId],
					},
					startTime: instant('09:00', day),
				},
			});
		}
	});
	it('reports 12 completed, 6 scheduled and 12 remaining hours of a 30-hour course', async () => {
		const data = (day: number, status: LessonStatus) => ({
			courseId: ids.courseId,
			studentId: ids.studentId,
			instructorId: ids.instructorId,
			vehicleId: ids.vehicleId,
			lessonType: LessonType.PRACTICE,
			status,
			startTime: instant('09:00', addDays(testDate, day)),
			endTime: instant('11:00', addDays(testDate, day)),
		});
		const lessons = await prisma.lesson.createManyAndReturn({
			data: [
				...[-10, -9, -8, -7, -6, -5].map((day) =>
					data(day, LessonStatus.COMPLETED),
				),
				...[15, 16, 17].map((day) => data(day, LessonStatus.SCHEDULED)),
				data(18, LessonStatus.CANCELLED),
				{ ...data(19, LessonStatus.SCHEDULED), deletedAt: new Date() },
				{
					...data(20, LessonStatus.SCHEDULED),
					lessonType: LessonType.THEORY,
				},
			],
			select: { id: true },
		});
		try {
			expect(
				await getStudentPracticeSummary(
					actor,
					ids.studentUserId,
					ids.courseId,
				),
			).toEqual({
				courseId: ids.courseId,
				planningDuration: {
					defaultMinutes: 60,
					minMinutes: 60,
					maxMinutes: 120,
				},
				totalMinutes: 1800,
				completedMinutes: 720,
				scheduledMinutes: 360,
				remainingMinutes: 720,
				pendingSettlementMinutes: 0,
				noShowMinutes: 0,
				canBook: true,
			});
		} finally {
			await prisma.lesson.deleteMany({
				where: { id: { in: lessons.map((row) => row.id) } },
			});
		}
	});

	it('reclassifies 90 pending minutes once, independent of a coincident instructor event', async () => {
		const course = await prisma.course.create({
			data: {
				schoolId: ids.schoolId,
				courseTypeId: ids.courseTypeId,
				name: 'Five-hour attendance package',
				category: 'B',
				kind: CourseKind.EXTRA,
				totalHours: 5,
				participants: { create: { studentId: ids.studentId } },
			},
		});
		const day = addDays(testDate, -12);
		const startTime = instant('08:00', day);
		const endTime = instant('09:30', day);
		const student = { id: ids.studentUserId, role: Role.STUDENT };
		const practiceSummary = () =>
			getStudentPracticeSummary(actor, ids.studentUserId, course.id);
		try {
			const lesson = await prisma.lesson.create({
				data: {
					courseId: course.id,
					studentId: ids.studentId,
					instructorId: ids.instructorId,
					lessonType: LessonType.PRACTICE,
					vehicleId: ids.vehicleId,
					startTime,
					endTime,
				},
			});
			const event = await prisma.instructorEvent.create({
				data: {
					courseId: course.id,
					schoolId: ids.schoolId,
					instructorId: ids.instructorId,
					type: EventType.DRIVE,
					vehicleId: ids.vehicleId,
					status: EventStatus.NO_SHOW,
					startTime,
					endTime,
					participants: { create: { studentId: ids.studentId } },
				},
			});
			expect(await practiceSummary()).toMatchObject({
				totalMinutes: 300,
				completedMinutes: 0,
				pendingSettlementMinutes: 90,
				noShowMinutes: 0,
				remainingMinutes: 210,
			});
			expect(
				(await getLessonById(actor, lesson.id)).lesson.settlement,
			).toEqual({
				packageMinutes: 90,
				drivenMinutes: 0,
				instructorCreditedMinutes: 0,
			});
			await confirmLessonNoShow(actor, lesson.id, {
				expectedStartTime: startTime.toISOString(),
				expectedEndTime: endTime.toISOString(),
			});
			expect(await practiceSummary()).toMatchObject({
				totalMinutes: 300,
				completedMinutes: 0,
				pendingSettlementMinutes: 0,
				noShowMinutes: 90,
				remainingMinutes: 210,
			});
			const detail = (await getLessonById(actor, lesson.id)).lesson;
			expect(detail.instructor.id).toBe(ids.instructorId);
			expect(detail.settlement).toEqual({
				packageMinutes: 90,
				drivenMinutes: 0,
				instructorCreditedMinutes: 90,
			});
			const courses = await listCoursesForCurrentUser(
				student.id,
				student.role,
			);
			expect(courses.find((item) => item.id === course.id)).toMatchObject(
				{
					completedMinutes: 0,
					bookedMinutes: 90,
					remainingBookableMinutes: 210,
					progress: 0,
				},
			);
			const { items } = await getMySchedule(student, {
				dateFrom: day,
				dateTo: day,
			});
			expect(items).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						id: lesson.id,
						kind: 'lesson',
						status: 'NO_SHOW',
					}),
					expect.objectContaining({
						id: event.id,
						kind: 'instructor_event',
						status: 'NO_SHOW',
					}),
				]),
			);
			const studentLesson = items.find((item) => item.id === lesson.id);
			expect(studentLesson).not.toHaveProperty('noShowConfirmedByUserId');
			expect(studentLesson).not.toHaveProperty('studentCancellation');
		} finally {
			await prisma.instructorEvent.deleteMany({
				where: { courseId: course.id },
			});
			await prisma.course.delete({ where: { id: course.id } });
		}
	});

	it('scopes the practice summary to the selected enrollment and lets only one booking consume the last hour', async () => {
		const course = await prisma.course.create({
			data: {
				schoolId: ids.schoolId,
				courseTypeId: ids.courseTypeId,
				name: 'Additional hour',
				category: 'B',
				kind: CourseKind.EXTRA,
				totalHours: 1,
				participants: {
					create: [
						{ studentId: ids.studentId },
						{ studentId: ids.secondStudentId },
					],
				},
			},
		});
		try {
			const summary = () =>
				getStudentPracticeSummary(actor, ids.studentUserId, course.id);
			expect(await summary()).toMatchObject({
				remainingMinutes: 60,
				canBook: true,
			});
			await expect(
				getStudentPracticeSummary(
					{ id: ids.foreignManagerUserId, role: Role.MANAGER },
					ids.studentUserId,
					course.id,
				),
			).rejects.toMatchObject({ statusCode: 403 });
			await expect(
				getStudentPracticeSummary(
					actor,
					ids.studentUserId,
					randomUUID(),
				),
			).rejects.toMatchObject({ statusCode: 404 });
			const date = addDays(testDate, 11);
			const slots = [
				['10:00', '11:00'],
				['12:00', '13:00'],
			] as const;
			const bookings = await Promise.allSettled(
				slots.map(([start, end]) =>
					bookLesson(actor, {
						...lessonPayload(start, end, { date }),
						courseId: course.id,
					}),
				),
			);
			expect(
				bookings.filter((result) => result.status === 'fulfilled'),
			).toHaveLength(1);
			expect(
				bookings.find((result) => result.status === 'rejected'),
			).toMatchObject({
				reason: { reason: 'COURSE_LIMIT_EXCEEDED', statusCode: 409 },
			});
			expect(await summary()).toMatchObject({
				remainingMinutes: 0,
				scheduledMinutes: 60,
				canBook: false,
			});
			expect(
				await getStudentPracticeSummary(
					actor,
					ids.studentUserId,
					ids.courseId,
				),
			).toMatchObject({ remainingMinutes: 1800 });
			expect(
				await getStudentPracticeSummary(
					actor,
					ids.secondStudentUserId,
					course.id,
				),
			).toMatchObject({ remainingMinutes: 60 });
			await prisma.courseParticipant.updateMany({
				where: { courseId: course.id, studentId: ids.secondStudentId },
				data: { status: 'FINISHED' },
			});
			expect(
				await getStudentPracticeSummary(
					actor,
					ids.secondStudentUserId,
					course.id,
				),
			).toMatchObject({ remainingMinutes: 60, canBook: false });
			await prisma.course.update({
				where: { id: course.id },
				data: { kind: CourseKind.THEORY_GROUP },
			});
			expect(await summary()).toMatchObject({
				remainingMinutes: null,
				canBook: false,
			});
		} finally {
			await prisma.course.delete({ where: { id: course.id } });
		}
	});

	it('plans three irregular lessons for the same enrollment and filters both lessons and events before pagination', async () => {
		const date = addDays(testDate, 6);
		const course = await prisma.course.create({
			data: {
				schoolId: ids.schoolId,
				courseTypeId: ids.courseTypeId,
				name: 'Additional package',
				category: 'B',
				kind: CourseKind.EXTRA,
				totalHours: 10,
				participants: { create: { studentId: ids.studentId } },
			},
		});
		try {
			const query = schoolAvailabilitySlotsQuerySchema.parse({
				dateFrom: date,
				dateTo: date,
				courseId: course.id,
				studentUserId: ids.studentUserId,
				instructorIds: ids.secondInstructorId,
				timeFrom: '09:00',
				timeTo: '13:00',
				offset: 0,
				limit: 1,
			});
			const theory = await createInstructorEvent(
				actor,
				eventPayload('11:00', '12:00', {
					date,
					type: EventType.THEORY,
				}),
			);
			await replaceEventStudents(actor, theory.event.id, {
				expectedStudentIds: [],
				studentIds: [ids.studentUserId],
			});
			const summary = () =>
				getStudentPracticeSummary(actor, ids.studentUserId, course.id);
			for (const [offset, start, end, remaining] of [
				[0, '09:00', '10:30', 510],
				[3, '14:00', '15:00', 450],
				[7, '16:00', '17:00', 390],
			] as const) {
				await bookLesson(actor, {
					...lessonPayload(start, end, {
						date: addDays(date, offset),
					}),
					courseId: course.id,
				});
				expect(await summary()).toMatchObject({
					remainingMinutes: remaining,
				});
			}
			// The other instructor is free, but this student has both a lesson and a theory block.
			await expect(
				listSchoolAvailabilitySlots(actor, ids.schoolId, query),
			).resolves.toMatchObject({
				total: 1,
				slots: [
					{
						startTime: '12:00',
						instructorId: ids.secondInstructorId,
					},
				],
			});
			await expect(
				listSchoolAvailabilitySlots(actor, ids.schoolId, {
					...query,
					offset: 1,
				}),
			).resolves.toEqual({ total: 1, slots: [] });
			await expect(
				listSchoolAvailabilitySlots(actor, ids.schoolId, {
					...query,
					studentUserId: ids.foreignStudentUserId,
				}),
			).rejects.toMatchObject({ statusCode: 404 });
			await expect(
				listSchoolAvailabilitySlots(actor, ids.schoolId, {
					...query,
					studentUserId: ids.secondStudentUserId,
				}),
			).rejects.toMatchObject({ statusCode: 404 });
			await expect(
				listSchoolAvailabilitySlots(
					{ id: ids.foreignManagerUserId, role: Role.MANAGER },
					ids.schoolId,
					query,
				),
			).rejects.toMatchObject({ statusCode: 403 });
			await expect(
				listSchoolAvailabilitySlots(
					{ id: ids.studentUserId, role: Role.STUDENT },
					ids.schoolId,
					query,
				),
			).rejects.toMatchObject({ statusCode: 403 });
		} finally {
			await prisma.course.delete({ where: { id: course.id } });
		}
	});

	it('explains only vehicle conflicts in office planning and preserves the same start for shorter lessons', async () => {
		const date = addDays(testDate, 21);
		const query = schoolAvailabilitySlotsQuerySchema.parse({
			dateFrom: date,
			dateTo: date,
			courseId: ids.courseId,
			studentUserId: ids.studentUserId,
			instructorIds: ids.secondInstructorId,
			timeFrom: '10:00',
			timeTo: '12:30',
			slotDurationMinutes: 90,
			includeVehicleConflicts: 'true',
			limit: 1,
		});
		const read = (overrides: Partial<typeof query> = {}) =>
			listSchoolAvailabilitySlots(actor, ids.schoolId, {
				...query,
				...overrides,
			});
		const events = await prisma.instructorEvent.createManyAndReturn({
			data: [
				{ start: '09:00', end: '10:00', vehicleId: ids.vehicleId },
				{ start: '11:00', end: '11:30', vehicleId: ids.vehicleId },
				{
					start: '10:00',
					end: '11:00',
					vehicleId: ids.secondVehicleId,
				},
			].map(({ start, end, vehicleId }) => ({
				schoolId: ids.schoolId,
				instructorId: ids.instructorId,
				vehicleId,
				type: EventType.DRIVE,
				startTime: instant(start, date),
				endTime: instant(end, date),
			})),
			select: { id: true, vehicleId: true },
		});
		try {
			const first = await read();
			expect(first).toMatchObject({
				total: 2,
				slots: [
					{
						startTime: '10:00',
						endTime: '11:30',
						availability: 'blocked',
						reasonCode: 'NO_VEHICLE_FOR_FULL_SLOT',
					},
				],
			});
			const second = await read({ offset: 1 });
			expect(second).toMatchObject({
				total: 2,
				slots: [
					{
						startTime: '11:00',
						endTime: '12:30',
						availability: 'available',
					},
				],
			});
			const shorter = await read({ slotDurationMinutes: 60 });
			expect(shorter.slots[0]).toMatchObject({
				startTime: '10:00',
				endTime: '11:00',
				availability: 'available',
			});
			expect(shorter.slots[0]).not.toHaveProperty('reasonCode');
			const legacy = await read({
				includeVehicleConflicts: false,
				slotDurationMinutes: 60,
			});
			expect(legacy.slots[0]).not.toHaveProperty('availability');
			const student = { id: ids.studentUserId, role: Role.STUDENT };
			await expect(
				listSchoolAvailabilitySlots(student, ids.schoolId, {
					...query,
					studentUserId: undefined,
				}),
			).rejects.toMatchObject({ statusCode: 403 });
			const self = await listSchoolAvailabilitySlots(
				student,
				ids.schoolId,
				{
					...query,
					studentUserId: undefined,
					includeVehicleConflicts: false,
				},
			);
			expect(
				self.slots.every(
					(s) => s.startTime !== '10:00' && !('reasonCode' in s),
				),
			).toBe(true);
			await expect(
				read({ slotDurationMinutes: 30 }),
			).rejects.toMatchObject({ statusCode: 400 });
			await expect(
				read({ studentUserId: undefined }),
			).rejects.toMatchObject({ statusCode: 400 });
			await expect(
				read({ studentUserId: ids.foreignStudentUserId }),
			).rejects.toMatchObject({ statusCode: 404 });
			expect(
				await getStudentPracticeSummary(
					actor,
					ids.studentUserId,
					ids.courseId,
				),
			).toMatchObject({
				planningDuration: {
					defaultMinutes: 60,
					minMinutes: 60,
					maxMinutes: 120,
				},
			});
			await prisma.eventParticipant.create({
				data: {
					eventId: events.find(
						(e) => e.vehicleId === ids.secondVehicleId,
					)!.id,
					studentId: ids.studentId,
				},
			});
			const busyStudent = await read();
			expect(
				busyStudent.slots.map((slot) => slot.startTime),
			).not.toContain('10:00');
		} finally {
			await prisma.instructorEvent.deleteMany({
				where: { id: { in: events.map((e) => e.id) } },
			});
		}
	});

	it('allows an event to start exactly when an existing lesson ends', async () => {
		await prisma.lesson.create({
			data: {
				courseId: ids.courseId,
				studentId: ids.studentId,
				instructorId: ids.instructorId,
				vehicleId: ids.vehicleId,
				lessonType: LessonType.PRACTICE,
				startTime: instant('07:00'),
				endTime: instant('08:00'),
			},
		});

		await expect(
			createInstructorEvent(actor, eventPayload('08:00', '09:00')),
		).resolves.toEqual(
			expect.objectContaining({
				event: expect.objectContaining({ type: EventType.DRIVE }),
			}),
		);
	});

	it('rejects a lesson overlapping an instructor event', async () => {
		await createInstructorEvent(actor, eventPayload('09:00', '10:00'));

		await expect(
			bookLesson(actor, lessonPayload('09:00', '10:00')),
		).rejects.toMatchObject({ statusCode: 409 });
	});

	it('reports an instructor conflict but allows an adjacent window', async () => {
		await prisma.lesson.create({
			data: {
				courseId: ids.courseId,
				studentId: ids.studentId,
				instructorId: ids.instructorId,
				vehicleId: ids.vehicleId,
				lessonType: LessonType.PRACTICE,
				startTime: instant('09:00', earlyCheckDate),
				endTime: instant('10:00', earlyCheckDate),
			},
		});

		await expect(
			checkScheduleAvailability(actor, {
				intent: 'event_create',
				instructorId: ids.instructorId,
				eventType: EventType.DRIVE,
				date: earlyCheckDate,
				startTime: '09:00',
				endTime: '10:00',
			}),
		).resolves.toEqual({
			available: false,
			issues: [{ code: 'INSTRUCTOR_BUSY', field: 'instructorId' }],
			policy: { minDurationMinutes: 60, maxDurationMinutes: 120 },
		});

		await expect(
			checkScheduleAvailability(actor, {
				intent: 'event_create',
				instructorId: ids.instructorId,
				eventType: EventType.DRIVE,
				date: earlyCheckDate,
				startTime: '10:00',
				endTime: '11:00',
			}),
		).resolves.toEqual({
			available: true,
			issues: [],
			policy: { minDurationMinutes: 60, maxDurationMinutes: 120 },
		});
	});

	it('reports an instructor conflict for another student booking a lesson', async () => {
		await prisma.lesson.create({
			data: {
				courseId: ids.courseId,
				studentId: ids.studentId,
				instructorId: ids.instructorId,
				vehicleId: ids.vehicleId,
				lessonType: LessonType.PRACTICE,
				startTime: instant('12:00', earlyCheckDate),
				endTime: instant('13:00', earlyCheckDate),
			},
		});

		await expect(
			checkScheduleAvailability(actor, {
				intent: 'lesson_create',
				courseId: ids.courseId,
				studentId: ids.secondStudentUserId,
				instructorId: ids.instructorId,
				vehicleId: ids.secondVehicleId,
				date: earlyCheckDate,
				startTime: '12:00',
				endTime: '13:00',
			}),
		).resolves.toEqual({
			available: false,
			issues: [{ code: 'INSTRUCTOR_BUSY', field: 'instructorId' }],
			policy: { minDurationMinutes: 60, maxDurationMinutes: 120 },
		});
	});

	it('ignores a cancelled lesson when creating an event', async () => {
		await prisma.lesson.create({
			data: {
				courseId: ids.courseId,
				studentId: ids.studentId,
				instructorId: ids.instructorId,
				vehicleId: ids.vehicleId,
				lessonType: LessonType.PRACTICE,
				status: LessonStatus.CANCELLED,
				startTime: instant('10:00'),
				endTime: instant('11:00'),
			},
		});

		await expect(
			createInstructorEvent(actor, eventPayload('10:00', '11:00')),
		).resolves.toBeDefined();
	});

	it('ignores an inactive event when booking a lesson', async () => {
		await prisma.instructorEvent.create({
			data: {
				instructorId: ids.instructorId,
				schoolId: ids.schoolId,
				vehicleId: ids.vehicleId,
				type: EventType.DRIVE,
				isActive: false,
				startTime: instant('11:00'),
				endTime: instant('12:00'),
			},
		});

		await expect(
			bookLesson(actor, lessonPayload('11:00', '12:00')),
		).resolves.toBeDefined();
	});

	it('rejects the same instructor even when a different vehicle is selected', async () => {
		await createInstructorEvent(actor, eventPayload('12:00', '13:00'));

		await expect(
			createInstructorEvent(
				actor,
				eventPayload('12:00', '13:00', {
					vehicleId: ids.secondVehicleId,
				}),
			),
		).rejects.toMatchObject({ statusCode: 409 });
	});

	it('rejects the same vehicle even when a different instructor is selected', async () => {
		await createInstructorEvent(actor, eventPayload('13:00', '14:00'));

		await expect(
			createInstructorEvent(
				actor,
				eventPayload('13:00', '14:00', {
					instructorId: ids.secondInstructorId,
				}),
			),
		).rejects.toMatchObject({ statusCode: 409 });
	});

	it('preserves a 70-minute lesson and accepts just one concurrent move from the same snapshot', async () => {
		const date = addDays(testDate, 16);
		const course = await prisma.course.create({
			data: {
				schoolId: ids.schoolId,
				courseTypeId: ids.courseTypeId,
				name: 'Reschedule package',
				category: 'B',
				kind: CourseKind.PRACTICAL,
				totalHours: 2,
				participants: { create: { studentId: ids.studentId } },
			},
		});
		try {
			const original = await prisma.lesson.create({
				data: {
					courseId: course.id,
					studentId: ids.studentId,
					instructorId: ids.instructorId,
					vehicleId: ids.vehicleId,
					lessonType: LessonType.PRACTICE,
					startTime: instant('08:30', date),
					endTime: instant('09:40', date),
				},
			});
			const { id: lessonId, instructorId, vehicleId } = original;
			const optionsRequest = {
				intent: 'lesson_edit',
				date,
				instructorId,
				vehicleId: ids.vehicleId,
				lessonId,
			} as const;
			await prisma.lesson.create({
				data: {
					courseId: course.id,
					studentId: ids.studentId,
					instructorId,
					vehicleId,
					lessonType: LessonType.PRACTICE,
					deletedAt: new Date(),
					startTime: instant('14:00', testDate),
					endTime: instant('16:00', testDate),
				},
			});
			const options = await getScheduleAvailabilityOptions(actor, {
				...optionsRequest,
				keepDuration: true,
			});
			expect(options.options).toContainEqual({
				startTime: '09:00',
				endTimes: ['10:10'],
			});
			expect(options.options.every((o) => o.endTimes.length === 1)).toBe(
				true,
			);
			const flexible = await getScheduleAvailabilityOptions(
				actor,
				optionsRequest,
			);
			expect(
				flexible.options.find((o) => o.startTime === '09:00')?.endTimes,
			).toContain('10:15');

			const expectedLessonState = {
				instructorId,
				vehicleId,
				startTime: original.startTime.toISOString(),
				endTime: original.endTime.toISOString(),
			};
			const moves = await Promise.allSettled(
				[
					['09:00', '10:10'],
					['11:00', '12:10'],
				].map(([start, end]) =>
					updateLesson(actor, lessonId, {
						expectedLessonState,
						startTime: iso(start, date),
						endTime: iso(end, date),
					}),
				),
			);
			expect(moves.filter((m) => m.status === 'fulfilled')).toHaveLength(
				1,
			);
			expect(moves.find((m) => m.status === 'rejected')).toMatchObject({
				reason: { statusCode: 409 },
			});
			const saved = await prisma.lesson.findUniqueOrThrow({
				where: { id: lessonId },
			});
			expect(saved).toMatchObject({
				id: lessonId,
				instructorId,
				vehicleId,
				studentId: ids.studentId,
				courseId: course.id,
			});
			expect(saved.endTime.getTime() - saved.startTime.getTime()).toBe(
				70 * 60_000,
			);
			expect(
				(
					await getStudentPracticeSummary(
						actor,
						ids.studentUserId,
						course.id,
					)
				).remainingMinutes,
			).toBe(50);
		} finally {
			await prisma.course.delete({ where: { id: course.id } });
		}
	});

	it('allows exactly one of two concurrent lessons', async () => {
		const results = await Promise.allSettled([
			bookLesson(actor, lessonPayload('14:00', '15:00')),
			bookLesson(actor, lessonPayload('14:00', '15:00')),
		]);

		expect(
			results.filter((result) => result.status === 'fulfilled'),
		).toHaveLength(1);
		expect(
			results.filter((result) => result.status === 'rejected'),
		).toHaveLength(1);
	});

	it('applies school notice to existing student bookings, protects moved lessons and frees the cancelled slot', async () => {
		const date = addDays(testDate, 15);
		const student = { id: ids.studentUserId, role: Role.STUDENT };
		const scheduleRange = { dateFrom: date, dateTo: date };
		const { lesson } = await bookLesson(
			actor,
			lessonPayload('10:00', '11:00', { date }),
		);
		const initialPeriod = {
			expectedStartTime: lesson.startTime,
			expectedEndTime: lesson.endTime,
		};
		const movedPeriod = {
			expectedStartTime: iso('11:00', date),
			expectedEndTime: iso('12:00', date),
		};
		try {
			await updateDrivingSchoolForOwner(actor.id, ids.schoolId, {
				studentCancellationNoticeHours: 720,
			});
			const { items } = await getMySchedule(student, scheduleRange);
			expect(items.find((i) => i.id === lesson.id)).toMatchObject({
				studentCancellation: { noticeHours: 720, allowed: false },
			});
			await expect(
				cancelOwnLesson(student, lesson.id, initialPeriod),
			).rejects.toMatchObject({
				statusCode: 409,
				code: 'CANCELLATION_DEADLINE_PASSED',
			});
			await updateDrivingSchoolForOwner(actor.id, ids.schoolId, {
				studentCancellationNoticeHours: 0,
			});
			await updateLesson(actor, lesson.id, {
				startTime: movedPeriod.expectedStartTime,
				endTime: movedPeriod.expectedEndTime,
			});
			await expect(
				cancelOwnLesson(student, lesson.id, initialPeriod),
			).rejects.toMatchObject({
				statusCode: 409,
				code: 'LESSON_CHANGED',
				publicDetails: {
					currentStartTime: movedPeriod.expectedStartTime,
					currentEndTime: movedPeriod.expectedEndTime,
				},
			});
			expect(
				await prisma.lesson.findUnique({ where: { id: lesson.id } }),
			).toMatchObject({
				status: 'SCHEDULED',
				startTime: instant('11:00', date),
			});
			const cancellations = await Promise.allSettled([
				cancelOwnLesson(student, lesson.id, movedPeriod),
				cancelOwnLesson(student, lesson.id, movedPeriod),
			]);
			expect(
				cancellations.filter((c) => c.status === 'fulfilled'),
			).toHaveLength(1);
			expect(
				cancellations.find((c) => c.status === 'rejected'),
			).toMatchObject({
				reason: { statusCode: 409, code: 'LESSON_ALREADY_CANCELLED' },
			});
			const { lesson: replacement } = await bookLesson(
				actor,
				lessonPayload('11:00', '12:00', { date }),
			);
			await updateDrivingSchoolForOwner(actor.id, ids.schoolId, {
				studentCancellationNoticeHours: 720,
			});
			await cancelLesson(actor, replacement.id);
			const history = await getScheduleForTarget(actor, {
				...scheduleRange,
				studentId: ids.studentId,
				schoolId: ids.schoolId,
				includeCancelled: 'true',
			});
			expect(history.items.find((i) => i.id === lesson.id)).toMatchObject(
				{
					status: 'CANCELLED',
					cancellation: {
						at: expect.any(String),
						by: { firstName: 'First', lastName: 'Student' },
					},
				},
			);
			expect(
				history.items.find((i) => i.id === replacement.id),
			).toMatchObject({
				status: 'CANCELLED',
				cancellation: {
					at: expect.any(String),
					by: { firstName: 'Hardening', lastName: 'Manager' },
				},
			});
			expect(
				(await getMySchedule(student, scheduleRange)).items,
			).toHaveLength(0);
		} finally {
			await updateDrivingSchoolForOwner(actor.id, ids.schoolId, {
				studentCancellationNoticeHours: 0,
			});
		}
	});

	it('checks the server instant at confirmation and accepts a request exactly at the 24h deadline', async () => {
		const date = addDays(testDate, 16);
		const student = { id: ids.studentUserId, role: Role.STUDENT };
		const { lesson } = await bookLesson(
			actor,
			lessonPayload('13:00', '14:00', { date }),
		);
		const expected = {
			expectedStartTime: lesson.startTime,
			expectedEndTime: lesson.endTime,
		};
		const deadline = Date.parse(lesson.startTime) - 24 * 3_600_000;
		try {
			await updateDrivingSchoolForOwner(actor.id, ids.schoolId, {
				studentCancellationNoticeHours: 24,
			});
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(deadline + 1000);
			await expect(
				cancelOwnLesson(student, lesson.id, expected),
			).rejects.toMatchObject({
				statusCode: 409,
				code: 'CANCELLATION_DEADLINE_PASSED',
			});
			vi.setSystemTime(deadline);
			await cancelOwnLesson(student, lesson.id, expected);
			expect(
				await prisma.lesson.findUnique({ where: { id: lesson.id } }),
			).toMatchObject({
				status: 'CANCELLED',
				cancelledAt: new Date(deadline),
				cancelledByUserId: student.id,
			});
		} finally {
			vi.useRealTimers();
			await updateDrivingSchoolForOwner(actor.id, ids.schoolId, {
				studentCancellationNoticeHours: 0,
			});
		}
	});

	it('allows exactly one concurrent lesson or event for the same resources', async () => {
		const results = await Promise.allSettled([
			bookLesson(actor, lessonPayload('15:00', '16:00')),
			createInstructorEvent(actor, eventPayload('15:00', '16:00')),
		]);

		expect(
			results.filter((result) => result.status === 'fulfilled'),
		).toHaveLength(1);
		expect(
			results.filter((result) => result.status === 'rejected'),
		).toHaveLength(1);
	});

	it('rejects adding a participant who has an overlapping lesson', async () => {
		const theory = await createInstructorEvent(
			actor,
			eventPayload('16:00', '17:00', { type: EventType.THEORY }),
		);
		await prisma.lesson.create({
			data: {
				courseId: ids.courseId,
				studentId: ids.studentId,
				instructorId: ids.secondInstructorId,
				vehicleId: ids.secondVehicleId,
				lessonType: LessonType.PRACTICE,
				startTime: instant('16:00'),
				endTime: instant('17:00'),
			},
		});

		await expect(
			replaceEventStudents(actor, theory.event.id, {
				expectedStudentIds: [],
				studentIds: [ids.studentUserId],
			}),
		).rejects.toMatchObject({ statusCode: 409 });
		await expect(
			prisma.eventParticipant.count({
				where: { eventId: theory.event.id },
			}),
		).resolves.toBe(0);
	});

	it('uses instructor hours for lesson options and edits after school hours change', async () => {
		const date = addDays(testDate, 23);
		const { instructorId, vehicleId, schoolId } = ids;
		const lesson = await prisma.lesson.create({
			data: {
				courseId: ids.courseId,
				studentId: ids.studentId,
				instructorId,
				vehicleId,
				lessonType: LessonType.PRACTICE,
				startTime: instant('12:00', date),
				endTime: instant('13:00', date),
			},
		});
		const app = express();
		app.use(express.json(), (req, _res, next) => {
			Object.assign(req, { user: actor });
			next();
		});
		app.post(
			'/schedule/availability-options',
			postScheduleAvailabilityOptionsHandler,
		);
		app.patch('/lessons/:id', patchLessonHandler);
		const server = app.listen(0, '127.0.0.1');
		await new Promise<void>((resolve) => server.once('listening', resolve));
		const url =
			'http://127.0.0.1:' +
			(server.address() as import('node:net').AddressInfo).port;
		const where = { schoolId };
		const saved = await prisma.schoolSettings.findUniqueOrThrow({
			where,
			select: { workingHoursStart: true, workingHoursEnd: true },
		});
		try {
			await prisma.schoolSettings.update({
				where,
				data: {
					workingHoursStart: new Date('1970-01-01T12:00Z'),
					workingHoursEnd: new Date('1970-01-01T15:00Z'),
				},
			});
			const headers = { 'Content-Type': 'application/json' };
			const response = await fetch(
				url + '/schedule/availability-options',
				{
					method: 'POST',
					headers,
					body: JSON.stringify({
						intent: 'lesson_edit',
						date,
						lessonId: lesson.id,
						instructorId,
						vehicleId,
						keepDuration: true,
					}),
				},
			);
			expect(response.status).toBe(200);
			const { data } = await response.json();
			for (const [start, end] of [
				['09:00', '10:00'],
				['14:00', '15:00'],
				['16:00', '17:00'],
			]) {
				expect(data.options).toContainEqual({
					startTime: start,
					endTimes: [end],
				});
				const current = await prisma.lesson.findUniqueOrThrow({
					where: { id: lesson.id },
				});
				const expectedLessonState = {
					instructorId,
					vehicleId,
					startTime: current.startTime.toISOString(),
					endTime: current.endTime.toISOString(),
				};
				const result = await fetch(url + '/lessons/' + lesson.id, {
					method: 'PATCH',
					headers,
					body: JSON.stringify({
						expectedLessonState,
						startTime: iso(start, date),
						endTime: iso(end, date),
					}),
				});
				expect(result.status).toBe(200);
				expect(
					await prisma.lesson.findUnique({
						where: { id: lesson.id },
					}),
				).toMatchObject({
					startTime: instant(start, date),
					endTime: instant(end, date),
				});
			}
		} finally {
			server.close();
			await prisma.schoolSettings.update({ where, data: saved });
			await prisma.lesson.delete({ where: { id: lesson.id } });
		}
	});
	it('shows only the corrected theory time in the student plan', async () => {
		const date = addDays(testDate, 35);
		const { event } = await createInstructorEvent(
			actor,
			eventPayload('11:00', '11:45', { type: EventType.THEORY, date }),
		);
		await replaceEventStudents(actor, event.id, {
			expectedStudentIds: [],
			studentIds: [ids.studentUserId],
		});
		const plan = async () =>
			(
				await listStudentInstructorEvents(
					ids.studentUserId,
					Role.STUDENT,
					ids.studentUserId,
					{},
				)
			).events.find((item) => item.id === event.id);
		const time = (start: string, end: string) => ({
			startTime: iso(start, date),
			endTime: iso(end, date),
		});
		await expect(
			updateInstructorEvent(actor, event.id, time('10:00', '11:45')),
		).rejects.toMatchObject({ statusCode: 400 });
		expect(await plan()).toMatchObject(time('11:00', '11:45'));
		await updateInstructorEvent(actor, event.id, time('10:00', '10:45'));
		expect(await plan()).toMatchObject(time('10:00', '10:45'));
	});
	it.each([2, 4])(
		'rejects stale participant replacement at capacity %i',
		async (capacity) => {
			const { event } = await createInstructorEvent(actor, {
				...eventPayload('17:00', '18:00', { type: EventType.THEORY }),
				capacity,
			});
			try {
				const original = [ids.studentUserId];
				const updated = [...original, ids.secondStudentUserId];
				const save = (
					expectedStudentIds: string[],
					studentIds: string[],
				) =>
					replaceEventStudents(actor, event.id, {
						expectedStudentIds,
						studentIds,
					});
				await save([], original);
				await save(original, updated);
				await expect(
					save(original, [...original, ids.thirdStudentUserId]),
				).rejects.toMatchObject({
					statusCode: 409,
					message: expect.stringContaining(
						capacity === 2 ? 'Brak miejsc' : 'Lista uczestników',
					),
				});
				const roster = async () =>
					(
						await prisma.eventParticipant.findMany({
							where: { eventId: event.id },
							select: { student: { select: { userId: true } } },
						})
					)
						.map((row) => row.student.userId)
						.sort();
				expect(await roster()).toEqual([...updated].sort());
				const inPlan = async (userId: string) =>
					(
						await listStudentInstructorEvents(
							userId,
							Role.STUDENT,
							userId,
							{},
						)
					).events.some((item) => item.id === event.id);
				expect(await inPlan(ids.secondStudentUserId)).toBe(true);
				expect(await inPlan(ids.thirdStudentUserId)).toBe(false);
				await save(updated, original);
				expect(await inPlan(ids.secondStudentUserId)).toBe(false);
				expect(await roster()).toEqual(original);
			} finally {
				await prisma.instructorEvent.delete({
					where: { id: event.id },
				});
			}
		},
	);
	it('does not partially replace participants when capacity is exceeded', async () => {
		const theory = await createInstructorEvent(actor, {
			...eventPayload('17:00', '18:00', { type: EventType.THEORY }),
			capacity: 1,
		});

		await expect(
			replaceEventStudents(actor, theory.event.id, {
				expectedStudentIds: [],
				studentIds: [ids.studentUserId, ids.secondStudentUserId],
			}),
		).rejects.toMatchObject({ statusCode: 409 });
		await expect(
			prisma.eventParticipant.count({
				where: { eventId: theory.event.id },
			}),
		).resolves.toBe(0);
	});

	it('does not let a manager schedule an instructor from another school', async () => {
		await expect(
			createInstructorEvent(
				actor,
				eventPayload('13:00', '14:00', {
					instructorId: ids.foreignInstructorId,
					vehicleId: ids.foreignVehicleId,
					date: raceDate,
				}),
			),
		).rejects.toMatchObject({ statusCode: 403 });
	});

	it('does not let an event use a vehicle from another school', async () => {
		await expect(
			createInstructorEvent(
				actor,
				eventPayload('13:00', '14:00', {
					vehicleId: ids.foreignVehicleId,
					date: raceDate,
				}),
			),
		).rejects.toMatchObject({ statusCode: 400 });
	});

	it('does not let a theory event include a student from another school', async () => {
		const theory = await createInstructorEvent(
			actor,
			eventPayload('14:00', '15:00', {
				type: EventType.THEORY,
				date: raceDate,
			}),
		);

		await expect(
			replaceEventStudents(actor, theory.event.id, {
				expectedStudentIds: [],
				studentIds: [ids.foreignStudentUserId],
			}),
		).rejects.toMatchObject({ statusCode: 422 });
	});

	it('allows exactly one concurrent participant assignment or lesson', async () => {
		const theory = await createInstructorEvent(
			actor,
			eventPayload('07:00', '08:00', {
				type: EventType.THEORY,
				date: raceDate,
			}),
		);

		const results = await Promise.allSettled([
			replaceEventStudents(actor, theory.event.id, {
				expectedStudentIds: [],
				studentIds: [ids.studentUserId],
			}),
			bookLesson(
				actor,
				lessonPayload('07:00', '08:00', {
					instructorId: ids.secondInstructorId,
					vehicleId: ids.secondVehicleId,
					date: raceDate,
				}),
			),
		]);

		expect(
			results.filter((result) => result.status === 'fulfilled'),
		).toHaveLength(1);
		expect(
			results.filter((result) => result.status === 'rejected'),
		).toHaveLength(1);
		const [participantCount, lessonCount] = await Promise.all([
			prisma.eventParticipant.count({
				where: { eventId: theory.event.id, studentId: ids.studentId },
			}),
			prisma.lesson.count({
				where: {
					studentId: ids.studentId,
					startTime: instant('07:00', raceDate),
				},
			}),
		]);
		expect(participantCount + lessonCount).toBe(1);
	});

	it('creates only one theory block for two simultaneous submissions', async () => {
		const date = addDays(testDate, 2);
		const payload = eventPayload('10:00', '10:45', {
			type: EventType.THEORY,
			date,
		});
		const results = await Promise.allSettled([
			createInstructorEvent(actor, payload),
			createInstructorEvent(actor, payload),
		]);

		expect(
			results.filter((result) => result.status === 'fulfilled'),
		).toHaveLength(1);
		expect(results).toContainEqual(
			expect.objectContaining({
				status: 'rejected',
				reason: expect.objectContaining({
					statusCode: 409,
					reason: 'INSTRUCTOR_BUSY',
				}),
			}),
		);
		expect(
			await prisma.instructorEvent.count({
				where: {
					instructorId: ids.instructorId,
					startTime: instant('10:00', date),
				},
			}),
		).toBe(1);
	});

	it('allows exactly one concurrent lesson edit or conflicting event creation', async () => {
		const lesson = await prisma.lesson.create({
			data: {
				courseId: ids.courseId,
				studentId: ids.secondStudentId,
				instructorId: ids.instructorId,
				vehicleId: ids.vehicleId,
				lessonType: LessonType.PRACTICE,
				startTime: instant('08:00', raceDate),
				endTime: instant('09:00', raceDate),
			},
		});

		const results = await Promise.allSettled([
			updateLesson(actor, lesson.id, {
				startTime: iso('09:00', raceDate),
				endTime: iso('10:00', raceDate),
			}),
			createInstructorEvent(
				actor,
				eventPayload('09:00', '10:00', { date: raceDate }),
			),
		]);

		expect(
			results.filter((result) => result.status === 'fulfilled'),
		).toHaveLength(1);
		expect(
			results.filter((result) => result.status === 'rejected'),
		).toHaveLength(1);
		const [lessonCount, eventCount] = await Promise.all([
			prisma.lesson.count({
				where: {
					id: lesson.id,
					startTime: instant('09:00', raceDate),
				},
			}),
			prisma.instructorEvent.count({
				where: {
					instructorId: ids.instructorId,
					startTime: instant('09:00', raceDate),
				},
			}),
		]);
		expect(lessonCount + eventCount).toBe(1);
	});

	it('allows exactly one concurrent self-booking when only one vehicle is available', async () => {
		await prisma.vehicle.update({
			where: { id: ids.secondVehicleId },
			data: { availabilityStatus: VehicleAvailabilityStatus.UNAVAILABLE },
		});

		try {
			const results = await Promise.allSettled([
				bookOwnLesson(
					{ id: ids.studentUserId, role: Role.STUDENT },
					{
						courseId: ids.courseId,
						instructorId: ids.instructorId,
						startTime: iso('10:00', raceDate),
						endTime: iso('11:00', raceDate),
					},
				),
				bookOwnLesson(
					{ id: ids.secondStudentUserId, role: Role.STUDENT },
					{
						courseId: ids.courseId,
						instructorId: ids.secondInstructorId,
						startTime: iso('10:00', raceDate),
						endTime: iso('11:00', raceDate),
					},
				),
			]);

			expect(
				results.filter((result) => result.status === 'fulfilled'),
			).toHaveLength(1);
			expect(
				results.filter((result) => result.status === 'rejected'),
			).toHaveLength(1);
			await expect(
				prisma.lesson.count({
					where: {
						vehicleId: ids.vehicleId,
						startTime: instant('10:00', raceDate),
					},
				}),
			).resolves.toBe(1);
		} finally {
			await prisma.vehicle.update({
				where: { id: ids.secondVehicleId },
				data: { availabilityStatus: VehicleAvailabilityStatus.ACTIVE },
			});
		}
	});

	it('rejects a write when a vehicle becomes unavailable after preflight', async () => {
		const preflight = await checkScheduleAvailability(actor, {
			intent: 'event_create',
			instructorId: ids.instructorId,
			eventType: EventType.DRIVE,
			vehicleId: ids.vehicleId,
			date: raceDate,
			startTime: '11:00',
			endTime: '12:00',
		});
		expect(preflight.available).toBe(true);

		await prisma.vehicle.update({
			where: { id: ids.vehicleId },
			data: { availabilityStatus: VehicleAvailabilityStatus.UNAVAILABLE },
		});

		try {
			await expect(
				createInstructorEvent(
					actor,
					eventPayload('11:00', '12:00', { date: raceDate }),
				),
			).rejects.toMatchObject({ statusCode: 400 });
		} finally {
			await prisma.vehicle.update({
				where: { id: ids.vehicleId },
				data: { availabilityStatus: VehicleAvailabilityStatus.ACTIVE },
			});
		}
	});

	it('does not let a cancelled event block instructor or vehicle availability', async () => {
		await prisma.instructorEvent.create({
			data: {
				instructorId: ids.instructorId,
				schoolId: ids.schoolId,
				vehicleId: ids.vehicleId,
				type: EventType.DRIVE,
				status: EventStatus.CANCELLED,
				startTime: instant('12:00', raceDate),
				endTime: instant('13:00', raceDate),
			},
		});

		await expect(
			bookLesson(
				actor,
				lessonPayload('12:00', '13:00', { date: raceDate }),
			),
		).resolves.toBeDefined();
	});

	it('changes only one future lesson instructor after checking actual availability', async () => {
		const changeDate = addDays(testDate, 3);
		await prisma.course.update({
			where: { id: ids.courseId },
			data: { instructorId: ids.instructorId },
		});
		const original = await prisma.lesson.create({
			data: {
				courseId: ids.courseId,
				studentId: ids.studentId,
				instructorId: ids.instructorId,
				vehicleId: ids.vehicleId,
				lessonType: LessonType.PRACTICE,
				startTime: instant('10:00', changeDate),
				endTime: instant('11:00', changeDate),
			},
		});
		const untouched = await prisma.lesson.create({
			data: {
				courseId: ids.courseId,
				studentId: ids.secondStudentId,
				instructorId: ids.instructorId,
				vehicleId: ids.vehicleId,
				lessonType: LessonType.PRACTICE,
				startTime: instant('12:00', changeDate),
				endTime: instant('13:00', changeDate),
			},
		});
		const conflict = await prisma.lesson.create({
			data: {
				courseId: ids.courseId,
				studentId: ids.secondStudentId,
				instructorId: ids.secondInstructorId,
				vehicleId: ids.secondVehicleId,
				lessonType: LessonType.PRACTICE,
				startTime: instant('10:00', changeDate),
				endTime: instant('11:00', changeDate),
			},
		});
		const expectedLessonState = {
			instructorId: ids.instructorId,
			startTime: original.startTime.toISOString(),
			endTime: original.endTime.toISOString(),
			vehicleId: ids.vehicleId,
		};
		const query = {
			date: changeDate,
			startTime: '10:00',
			endTime: '11:00',
			vehicleId: ids.vehicleId,
		};

		await expect(
			getLessonInstructorOptions(actor, original.id, query),
		).resolves.toEqual({ instructors: [] });
		await expect(
			updateLesson(actor, original.id, {
				instructorId: ids.secondInstructorId,
				expectedLessonState,
			}),
		).rejects.toMatchObject({ statusCode: 409 });

		await prisma.lesson.delete({ where: { id: conflict.id } });
		const options = await getLessonInstructorOptions(
			actor,
			original.id,
			query,
		);
		expect(
			options.instructors.map((instructor) => instructor.id),
		).toContain(ids.secondInstructorId);

		await updateLesson(actor, original.id, {
			instructorId: ids.secondInstructorId,
			expectedLessonState,
		});
		const [changed, other, course] = await Promise.all([
			prisma.lesson.findUniqueOrThrow({ where: { id: original.id } }),
			prisma.lesson.findUniqueOrThrow({ where: { id: untouched.id } }),
			prisma.course.findUniqueOrThrow({ where: { id: ids.courseId } }),
		]);
		expect(changed.instructorId).toBe(ids.secondInstructorId);
		expect(changed.startTime).toEqual(original.startTime);
		expect(changed.endTime).toEqual(original.endTime);
		expect(changed.vehicleId).toBe(ids.vehicleId);
		expect(other.instructorId).toBe(ids.instructorId);
		expect(course.instructorId).toBe(ids.instructorId);
		await expect(
			updateLesson(actor, original.id, {
				instructorId: ids.instructorId,
				expectedLessonState,
			}),
		).rejects.toMatchObject({ statusCode: 409 });
	});
});
