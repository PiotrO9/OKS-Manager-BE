import { Prisma, Role } from '@prisma/client';
import { getPrisma } from '../../lib/prisma';
import { AppError } from '../../lib/http/AppError';
import {
	resolvePaymentEnrollment,
	type PaymentResource,
} from './paymentsAccess';
import { parseDateOnly } from './paymentsMappers';
import { listStudentPayments } from './paymentsQueries';
import type {
	CreateStudentPaymentInput,
	MarkStudentPaymentPaidInput,
	MarkStudentPaymentUnpaidInput,
	StudentPaymentsDto,
	UpdateStudentPaymentInput,
} from './types';

const prisma = getPrisma();

async function mutateStudentPayment(
	actorId: string,
	actorRole: Role,
	studentUserId: string,
	resource: PaymentResource,
	requestedSchoolId: string | undefined,
	mutate: (
		tx: Prisma.TransactionClient,
		courseParticipantId: string,
	) => Promise<unknown>,
): Promise<StudentPaymentsDto> {
	if (actorRole !== Role.MANAGER) throw AppError.forbidden('Forbidden');
	return prisma.$transaction(async (tx) => {
		// Match the user lock taken by transfers and account mutations.
		await tx.$queryRaw`SELECT id FROM users WHERE id = ${studentUserId}::uuid FOR UPDATE`;
		const { schoolId, courseParticipantId } =
			await resolvePaymentEnrollment(
				tx,
				actorId,
				actorRole,
				studentUserId,
				resource,
				requestedSchoolId,
			);
		await mutate(tx, courseParticipantId);
		return listStudentPayments(
			actorId,
			actorRole,
			studentUserId,
			{ schoolId },
			tx,
		);
	});
}

export async function createStudentPaymentForManager(
	actorId: string,
	actorRole: Role,
	studentUserId: string,
	input: CreateStudentPaymentInput,
): Promise<StudentPaymentsDto> {
	return mutateStudentPayment(
		actorId,
		actorRole,
		studentUserId,
		{ paymentPlanId: input.paymentPlanId },
		input.schoolId,
		(tx, courseParticipantId) =>
			tx.payment.create({
				data: {
					courseParticipantId,
					paymentPlanId: input.paymentPlanId,
					amount: new Prisma.Decimal(input.amount),
					dueDate: parseDateOnly(input.dueDate),
					method: input.method ?? null,
					status: 'PENDING',
				},
			}),
	);
}

async function updateOwnedPayment(
	tx: Prisma.TransactionClient,
	paymentId: string,
	courseParticipantId: string,
	data: Prisma.PaymentUpdateManyMutationInput,
) {
	const result = await tx.payment.updateMany({
		where: { id: paymentId, courseParticipantId },
		data,
	});
	if (!result.count) throw AppError.notFound('Payment not found');
}

export async function updateStudentPaymentForManager(
	actorId: string,
	actorRole: Role,
	studentUserId: string,
	paymentId: string,
	input: UpdateStudentPaymentInput,
): Promise<StudentPaymentsDto> {
	return mutateStudentPayment(
		actorId,
		actorRole,
		studentUserId,
		{ paymentId },
		input.schoolId,
		async (tx, courseParticipantId) => {
			if (input.assignToStudent) {
				const result = await tx.payment.updateMany({
					where: { id: paymentId, courseParticipantId: null },
					data: { courseParticipantId },
				});
				if (!result.count)
					throw AppError.conflict(
						'Rata została już przypisana. Odśwież listę płatności.',
					);
				return;
			}
			await updateOwnedPayment(tx, paymentId, courseParticipantId, {
				...(input.dueDate !== undefined
					? { dueDate: parseDateOnly(input.dueDate) }
					: {}),
				...(input.method !== undefined
					? { method: input.method ?? null }
					: {}),
			});
		},
	);
}

export async function markStudentPaymentPaidForManager(
	actorId: string,
	actorRole: Role,
	studentUserId: string,
	paymentId: string,
	input: MarkStudentPaymentPaidInput,
): Promise<StudentPaymentsDto & { alreadyPaid: boolean }> {
	let alreadyPaid = false;
	const payments = await mutateStudentPayment(
		actorId,
		actorRole,
		studentUserId,
		{ paymentId },
		input.schoolId,
		async (tx, courseParticipantId) => {
			const owner = { id: paymentId, courseParticipantId };
			const result = await tx.payment.updateMany({
				where: { ...owner, status: { not: 'PAID' } },
				data: {
					status: 'PAID',
					paidAt: parseDateOnly(input.paidAt) ?? new Date(),
				},
			});
			if (result.count) return;
			const paid = await tx.payment.findFirst({
				where: { ...owner, status: 'PAID' },
				select: { id: true },
			});
			if (!paid) throw AppError.notFound('Payment not found');
			alreadyPaid = true;
		},
	);
	return { ...payments, alreadyPaid };
}

export async function markStudentPaymentUnpaidForManager(
	actorId: string,
	actorRole: Role,
	studentUserId: string,
	paymentId: string,
	input: MarkStudentPaymentUnpaidInput,
): Promise<StudentPaymentsDto> {
	return mutateStudentPayment(
		actorId,
		actorRole,
		studentUserId,
		{ paymentId },
		input.schoolId,
		(tx, courseParticipantId) =>
			updateOwnedPayment(tx, paymentId, courseParticipantId, {
				status: 'PENDING',
				paidAt: null,
			}),
	);
}
