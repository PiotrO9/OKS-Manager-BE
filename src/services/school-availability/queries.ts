import { loadCourseVehicleSlotFilter } from './vehicleSlots';
import { getCoursePracticePackageBalance } from '../../lib/lesson-scheduling';
import { Role } from '@prisma/client';
import { AppError } from '../../lib/http/AppError';
import { filterInstructorIdsQualifiedForCourseType } from '../../lib/instructorCourseQualification';
import { getPrisma } from '../../lib/prisma';
import {
	instantToPolishDateTime,
	polishTodayYyyymmdd,
} from '../../lib/polishScheduleTime';
import type { SchoolAvailabilitySlotsQuery } from '../../schemas/school-availability.schemas';
import { generateSlotsInternal } from '../instructor-availability.service';
import { loadSchoolAndAssertSlotAccess } from './access';
import { loadStudentBusyIntervals } from './busyLessons';
import {
	addDaysYyyymmdd,
	compareYyyymmdd,
	slotOverlapsLesson,
	timeToMinutes,
	yyyymmddToDate,
} from './dateHelpers';
import { loadSchoolInstructorSelection } from './instructors';
import type { Actor, ListSchoolSlotsResult, SchoolSlotItemDto } from './types';

const prisma = getPrisma();

export async function listSchoolAvailabilitySlots(
	actor: Actor,
	schoolId: string,
	query: SchoolAvailabilitySlotsQuery,
): Promise<ListSchoolSlotsResult> {
	const school = await loadSchoolAndAssertSlotAccess(actor, schoolId);
	const explainVehicles = query.includeVehicleConflicts === true;
	if (explainVehicles) {
		if (actor.role !== Role.MANAGER && actor.role !== Role.ADMIN)
			throw AppError.forbidden('Forbidden');
		if (
			!query.studentUserId ||
			!query.courseId ||
			query.dateFrom !== query.dateTo ||
			query.lessonType === 'THEORY'
		)
			throw AppError.badRequest(
				'Vehicle conflicts require a student, course and single practice day',
			);
	}
	const slotDurationMinutes =
		query.slotDurationMinutes ??
		(explainVehicles
			? school.planningDuration.defaultMinutes
			: school.slotDurationMinutes);
	let planningStudentProfileId: string | undefined;
	if (query.studentUserId) {
		if (actor.role !== Role.MANAGER && actor.role !== Role.ADMIN) {
			throw AppError.forbidden('Forbidden');
		}
		if (!query.courseId)
			throw AppError.badRequest(
				'A course is required for student planning',
			);
		const enrollment = await prisma.courseParticipant.findFirst({
			where: {
				courseId: query.courseId,
				course: { schoolId: school.id, deletedAt: null },
				student: {
					userId: query.studentUserId,
					user: { deletedAt: null },
					studentSchools: { some: { schoolId: school.id } },
				},
			},
			select: {
				studentId: true,
				status: true,
				course: {
					select: { kind: true, totalHours: true, status: true },
				},
				student: { select: { user: { select: { isActive: true } } } },
			},
		});
		if (!enrollment) throw AppError.notFound('Student course not found');
		planningStudentProfileId = enrollment.studentId;
		if (explainVehicles) {
			if (
				enrollment.course.kind === 'THEORY_GROUP' ||
				enrollment.course.status !== 'active' ||
				enrollment.status !== 'ACTIVE' ||
				!enrollment.student.user.isActive
			)
				return { slots: [], total: 0 };
			const { minMinutes, maxMinutes } = school.planningDuration;
			if (
				slotDurationMinutes < minMinutes ||
				slotDurationMinutes > maxMinutes
			)
				throw AppError.badRequest(
					'Duration outside the school practice policy',
				);
			const { remainingMinutes } = await getCoursePracticePackageBalance(
				prisma,
				query.courseId,
				enrollment.studentId,
				enrollment.course.totalHours,
			);
			if (remainingMinutes < slotDurationMinutes)
				return { slots: [], total: 0 };
		}
	}

	let effectiveDateFrom = query.dateFrom;
	const effectiveDateToInput = query.dateTo;
	const today = polishTodayYyyymmdd();

	if (actor.role === Role.STUDENT || explainVehicles) {
		if (compareYyyymmdd(effectiveDateFrom, today) < 0) {
			effectiveDateFrom = today;
		}
	}

	const maxBookable = addDaysYyyymmdd(today, school.bookingMaxDaysAhead);
	let effectiveDateTo = effectiveDateToInput;
	if (compareYyyymmdd(effectiveDateTo, maxBookable) > 0) {
		effectiveDateTo = maxBookable;
	}

	if (compareYyyymmdd(effectiveDateFrom, effectiveDateTo) > 0) {
		return { slots: [], total: 0 };
	}

	const planningDay = yyyymmddToDate(effectiveDateFrom).getUTCDay();
	if (explainVehicles && (school.workingDaysMask & (1 << planningDay)) === 0)
		return { slots: [], total: 0 };

	const instructorSelection = await loadSchoolInstructorSelection(
		school.id,
		query.instructorIds,
	);
	let { instructorIds } = instructorSelection;
	const { metaById } = instructorSelection;

	let courseTypeId: string | undefined;
	if (query.courseId) {
		const course = await prisma.course.findFirst({
			where: {
				id: query.courseId,
				schoolId: school.id,
				deletedAt: null,
			},
			select: { instructorId: true, courseTypeId: true },
		});

		if (!course) {
			throw AppError.notFound('Course not found');
		}

		if (actor.role === Role.STUDENT) {
			const participant = await prisma.courseParticipant.findFirst({
				where: {
					courseId: query.courseId,
					student: { userId: actor.id },
				},
				select: { id: true },
			});
			if (!participant) {
				throw AppError.forbidden('Forbidden');
			}
		}

		if (
			course.instructorId &&
			actor.role !== Role.MANAGER &&
			actor.role !== Role.ADMIN
		) {
			instructorIds = instructorIds.filter(
				(id) => id === course.instructorId,
			);
		}
		courseTypeId = course.courseTypeId;
		instructorIds = await filterInstructorIdsQualifiedForCourseType(
			instructorIds,
			course.courseTypeId,
		);
	}

	const excludeMyLessons =
		query.excludeMyLessons ?? (actor.role === Role.STUDENT ? true : false);
	const busyIntervals = await loadStudentBusyIntervals(
		actor,
		effectiveDateFrom,
		effectiveDateTo,
		excludeMyLessons,
		planningStudentProfileId,
	);

	const timeFromMin = query.timeFrom ? timeToMinutes(query.timeFrom) : null;
	const timeToMin = query.timeTo ? timeToMinutes(query.timeTo) : null;
	const weekdaySet =
		query.weekdays && query.weekdays.length > 0
			? new Set(query.weekdays)
			: null;

	const vehicleFitsSlot = courseTypeId
		? await loadCourseVehicleSlotFilter(
				prisma,
				school.id,
				courseTypeId,
				effectiveDateFrom,
				effectiveDateTo,
			)
		: () => true;
	const all: SchoolSlotItemDto[] = [];
	const now = instantToPolishDateTime(new Date());
	const startGrid = explainVehicles
		? {
				stepMinutes: school.slotMustStartFullHour
					? 60
					: school.planningDuration.defaultMinutes,
				fullHour: school.slotMustStartFullHour,
			}
		: undefined;

	for (const instructorId of instructorIds) {
		const rawSlots = await generateSlotsInternal(
			instructorId,
			effectiveDateFrom,
			effectiveDateTo,
			slotDurationMinutes,
			startGrid,
		);
		const meta = metaById.get(instructorId);
		if (!meta) {
			continue;
		}

		for (const slot of rawSlots) {
			const day = yyyymmddToDate(slot.date);
			const dow = day.getUTCDay();
			if (weekdaySet && !weekdaySet.has(dow)) {
				continue;
			}

			const slotStartMin = timeToMinutes(slot.startTime);
			const slotEndMin = timeToMinutes(slot.endTime);

			if (
				explainVehicles &&
				slot.date === now.date &&
				slotStartMin <= now.minutes
			)
				continue;
			if (timeFromMin !== null && slotStartMin < timeFromMin) {
				continue;
			}
			if (timeToMin !== null && slotEndMin > timeToMin) {
				continue;
			}

			let blockedByStudent = false;
			for (const busyInterval of busyIntervals) {
				if (
					slotOverlapsLesson(
						slot.date,
						slotStartMin,
						slotEndMin,
						busyInterval.date,
						busyInterval.startMin,
						busyInterval.endMin,
					)
				) {
					blockedByStudent = true;
					break;
				}
			}
			if (blockedByStudent) {
				continue;
			}

			const fits = vehicleFitsSlot(slot);
			if (!fits && !explainVehicles) continue;
			all.push({
				instructorId,
				instructorFirstName: meta.firstName,
				instructorLastName: meta.lastName,
				date: slot.date,
				startTime: slot.startTime,
				endTime: slot.endTime,
				...(explainVehicles && {
					availability: fits
						? ('available' as const)
						: ('blocked' as const),
				}),
				...(!fits && {
					reasonCode: 'NO_VEHICLE_FOR_FULL_SLOT' as const,
				}),
			});
		}
	}

	const sort = query.sort ?? 'startTime';
	if (sort === 'instructorName') {
		all.sort((a, busyInterval) => {
			const ln = a.instructorLastName.localeCompare(
				busyInterval.instructorLastName,
			);
			if (ln !== 0) {
				return ln;
			}
			const fn = a.instructorFirstName.localeCompare(
				busyInterval.instructorFirstName,
			);
			if (fn !== 0) {
				return fn;
			}
			const dc = compareYyyymmdd(a.date, busyInterval.date);
			if (dc !== 0) {
				return dc;
			}
			return a.startTime.localeCompare(busyInterval.startTime);
		});
	} else {
		all.sort((a, busyInterval) => {
			const dc = compareYyyymmdd(a.date, busyInterval.date);
			if (dc !== 0) {
				return dc;
			}
			const tc = a.startTime.localeCompare(busyInterval.startTime);
			if (tc !== 0) {
				return tc;
			}
			return a.instructorId.localeCompare(busyInterval.instructorId);
		});
	}

	const total = all.length;
	const limit = query.limit ?? 200;
	const offset = query.offset ?? 0;
	const paged = all.slice(offset, offset + limit);

	return { slots: paged, total };
}
