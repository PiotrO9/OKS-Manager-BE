import { createHash } from 'node:crypto';
import { parseDate } from '@internationalized/date';
import { LessonStatus, Prisma, Role } from '@prisma/client';
import { AppError } from '../../lib/http/AppError';
import { getPrisma } from '../../lib/prisma';
import {
	getPracticeLessonDurationMinutes,
	getPracticeLessonSettlement,
} from '../../lib/practice-lesson-settlement';
import {
	instantToPolishDateTime,
	polishDayBounds,
} from '../../lib/polishScheduleTime';
import type { MonthlyReportQuery } from '../../schemas/monthlyReport.schemas';
import { ACTIVE_INSTRUCTOR_USER_WHERE } from './access';
import type { Actor } from './types';

export function reportMonthBounds(month: string) {
	const first = parseDate(month + '-01');
	const last = first.set({ day: first.calendar.getDaysInMonth(first) });
	return {
		gte: polishDayBounds(first.toString()).start,
		lt: polishDayBounds(last.toString()).end,
	};
}

type ReportLesson = {
	id: string;
	startTime: Date;
	endTime: Date;
	status: LessonStatus;
};

export function buildReportEntries(lessons: ReportLesson[]) {
	const summary = {
		completedMinutes: 0,
		noShowMinutes: 0,
		cancelledMinutes: 0,
		creditedMinutes: 0,
	};
	const rows = lessons.map((lesson) => {
		const { drivenMinutes, instructorCreditedMinutes } =
			getPracticeLessonSettlement(lesson);
		const durationMinutes = getPracticeLessonDurationMinutes(lesson);
		summary.completedMinutes += drivenMinutes;
		summary.creditedMinutes += instructorCreditedMinutes;
		if (lesson.status === 'NO_SHOW')
			summary.noShowMinutes += instructorCreditedMinutes;
		if (lesson.status === 'CANCELLED')
			summary.cancelledMinutes += durationMinutes;
		return {
			lessonId: lesson.id,
			startTime: lesson.startTime.toISOString(),
			endTime: lesson.endTime.toISOString(),
			status: lesson.status,
			durationMinutes,
			creditedMinutes: instructorCreditedMinutes,
		};
	});
	return { rows, summary };
}

export async function readMonthlyReport(
	actor: Actor,
	instructorId: string | undefined,
	query: MonthlyReportQuery,
) {
	if (
		instructorId === undefined
			? actor.role !== Role.INSTRUCTOR
			: actor.role !== Role.MANAGER && actor.role !== Role.ADMIN
	)
		throw AppError.forbidden('Forbidden');
	const bounds = reportMonthBounds(query.month);
	const data = await getPrisma().$transaction(
		async (tx) => {
			const assignment = await tx.instructorSchool.findFirst({
				where: {
					schoolId: query.schoolId,
					instructorId,
					school: {
						deletedAt: null,
						...(actor.role === Role.MANAGER
							? { ownerId: actor.id }
							: {}),
					},
					instructor: {
						user: ACTIVE_INSTRUCTOR_USER_WHERE,
						...(!instructorId ? { userId: actor.id } : {}),
					},
				},
				select: {
					instructorId: true,
					instructor: {
						select: {
							user: {
								select: { firstName: true, lastName: true },
							},
						},
					},
					school: { select: { name: true } },
				},
			});
			if (!assignment)
				throw AppError.notFound('Instructor not found in this school');
			const lessons = await tx.lesson.findMany({
				where: {
					deletedAt: null,
					instructorId: assignment.instructorId,
					course: { schoolId: query.schoolId },
					lessonType: 'PRACTICE',
					startTime: bounds,
					status: query.status,
				},
				orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
				select: {
					id: true,
					startTime: true,
					endTime: true,
					status: true,
				},
			});
			return {
				month: query.month,
				schoolId: query.schoolId,
				schoolName: assignment.school.name,
				instructorId: assignment.instructorId,
				instructorName: [
					assignment.instructor.user.firstName,
					assignment.instructor.user.lastName,
				]
					.join(' ')
					.trim(),
				...buildReportEntries(lessons),
			};
		},
		{ isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
	);
	const reportVersion = createHash('sha256')
		.update(JSON.stringify([query.status ?? null, data]))
		.digest('hex');
	if (query.format === 'csv' && query.reportVersion !== reportVersion)
		throw AppError.conflict(
			'Dane raportu zmieniły się. Odśwież raport, aby pobrać aktualny CSV.',
		).withCode('MONTHLY_REPORT_CHANGED');
	return { ...data, reportVersion };
}

const statusLabels: Record<LessonStatus, string> = {
	SCHEDULED: 'Zaplanowana',
	COMPLETED: 'Zrealizowana',
	NO_SHOW: 'Nieobecność',
	CANCELLED: 'Odwołana',
};

export function reportCsv({
	rows,
	summary,
}: ReturnType<typeof buildReportEntries>): string {
	const lines = ['Data;Początek;Koniec;Status;Czas (min);Zaliczono (min)'];
	for (const row of rows) {
		const start = instantToPolishDateTime(new Date(row.startTime));
		const end = instantToPolishDateTime(new Date(row.endTime));
		const date = start.date.split('-').reverse().join('.');
		lines.push(
			[
				date,
				start.time,
				end.time,
				statusLabels[row.status],
				row.durationMinutes,
				row.creditedMinutes,
			].join(';'),
		);
	}
	lines.push(
		'',
		'Podsumowanie;Minuty',
		'Zrealizowane;' + summary.completedMinutes,
		'Nieobecności;' + summary.noShowMinutes,
		'Odwołane;' + summary.cancelledMinutes,
		'Zaliczono;' + summary.creditedMinutes,
	);
	return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
