import { Prisma, Role } from '@prisma/client';
import { AppError } from '../../lib/http/AppError';
import { getPrisma } from '../../lib/prisma';
import type { StudentPaymentsQuery } from '../../lib/validation/uuid';
import { resolveActiveStudentSchoolId } from './schoolResolver';
import { assertActorCanListStudentsForSchool } from './access';
import { buildPaymentsDto, emptyPaymentsSummary } from './paymentsMappers';
import type { StudentPaymentPlanDto, StudentPaymentsDto } from './types';
import { mapPaymentStatus, paymentSortTime, toIsoOrNull } from './utils';

const prisma = getPrisma();

export async function listPaymentsForCurrentUser(
	actorId: string,
	actorRole: Role,
): Promise<StudentPaymentsDto> {
	if (actorRole !== Role.STUDENT) {
		return {
			payments: [],
			paymentPlans: [],
			summary: emptyPaymentsSummary,
		};
	}

	return listStudentPayments(actorId, actorRole, actorId, {});
}

export async function listStudentPayments(
	actorId: string,
	actorRole: Role,
	studentUserId: string,
	query: StudentPaymentsQuery,
	db: Prisma.TransactionClient = prisma,
): Promise<StudentPaymentsDto> {
	if (actorRole === Role.STUDENT && actorId !== studentUserId) {
		throw AppError.forbidden('Forbidden');
	}

	if (actorRole !== Role.STUDENT && !query.schoolId) {
		query = {
			...query,
			schoolId: await resolveActiveStudentSchoolId(studentUserId, db),
		};
	}

	if (actorRole !== Role.STUDENT) {
		await assertActorCanListStudentsForSchool(
			actorId,
			actorRole,
			query.schoolId!,
			db,
		);
	}

	const studentWhere: Prisma.StudentProfileWhereInput = {
		userId: studentUserId,
		user: { deletedAt: null },
	};

	if (query.schoolId) {
		studentWhere.OR = [
			{
				studentSchools: {
					some: {
						schoolId: query.schoolId,
						school: { deletedAt: null },
					},
				},
			},
			{
				courseParticipants: {
					some: {
						course: { schoolId: query.schoolId, deletedAt: null },
					},
				},
			},
		];
	}

	const student = await db.studentProfile.findFirst({
		where: studentWhere,
		select: { id: true },
	});

	if (!student) {
		throw AppError.notFound('Student not found');
	}

	const rows = await db.courseParticipant.findMany({
		where: {
			studentId: student.id,
			course: {
				deletedAt: null,
				...(query.schoolId ? { schoolId: query.schoolId } : {}),
			},
		},
		select: {
			course: {
				select: {
					id: true,
					name: true,
					paymentPlans: {
						select: {
							id: true,
							currency: true,
							payments: {
								where: {
									OR: [
										{
											courseParticipant: {
												studentId: student.id,
											},
										},
										...(query.schoolId
											? [{ courseParticipantId: null }]
											: []),
									],
								},
								select: {
									id: true,
									courseParticipantId: true,
									amount: true,
									dueDate: true,
									paidAt: true,
									status: true,
									method: true,
									createdAt: true,
								},
							},
						},
					},
				},
			},
		},
	});

	const payments = rows.flatMap((row) =>
		row.course.paymentPlans.flatMap((plan) =>
			plan.payments.map((payment) => {
				const date =
					payment.paidAt ?? payment.dueDate ?? payment.createdAt;

				return {
					id: payment.id,
					unassigned: payment.courseParticipantId === null,
					courseId: row.course.id,
					courseName: row.course.name,
					paymentPlanId: plan.id,
					amount: payment.amount.toString(),
					currency: plan.currency,
					status: mapPaymentStatus(payment.status),
					date: toIsoOrNull(date),
					dueDate: toIsoOrNull(payment.dueDate),
					paidAt: toIsoOrNull(payment.paidAt),
					method: payment.method,
					_sortTime: paymentSortTime(payment),
				};
			}),
		),
	);
	const paymentPlans: StudentPaymentPlanDto[] = rows.flatMap((row) =>
		row.course.paymentPlans.map((plan) => ({
			id: plan.id,
			courseId: row.course.id,
			courseName: row.course.name,
			currency: plan.currency,
		})),
	);
	paymentPlans.sort(
		(a, b) =>
			a.courseName.localeCompare(b.courseName, 'pl') ||
			a.id.localeCompare(b.id),
	);

	payments.sort((a, b) => b._sortTime - a._sortTime);

	return buildPaymentsDto(
		payments.map(({ _sortTime, ...payment }) => payment),
		paymentPlans,
		Boolean(query.schoolId),
		actorRole === Role.MANAGER,
	);
}
