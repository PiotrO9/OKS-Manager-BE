import { Role, type Prisma } from '@prisma/client';
import { AppError } from '../../lib/http/AppError';
import { assertActorCanListStudentsForSchool } from './access';

export type PaymentResource = { paymentPlanId: string } | { paymentId: string };

/** Use the enrollment in the payment plan's course, also after a school transfer. */
export async function resolvePaymentEnrollment(
	db: Prisma.TransactionClient,
	actorId: string,
	actorRole: Role,
	studentUserId: string,
	resource: PaymentResource,
	requestedSchoolId?: string,
) {
	const planFilter =
		'paymentPlanId' in resource
			? { id: resource.paymentPlanId }
			: { payments: { some: { id: resource.paymentId } } };

	const enrollment = await db.courseParticipant.findFirst({
		where: {
			student: { userId: studentUserId, user: { deletedAt: null } },
			course: { deletedAt: null, paymentPlans: { some: planFilter } },
		},
		select: { id: true, course: { select: { schoolId: true } } },
	});
	if (!enrollment) throw AppError.notFound('Payment resource not found');
	const { schoolId } = enrollment.course;
	await assertActorCanListStudentsForSchool(actorId, actorRole, schoolId, db);
	if (requestedSchoolId !== undefined && requestedSchoolId !== schoolId) {
		throw AppError.notFound('Payment school does not match');
	}
	return { schoolId, courseParticipantId: enrollment.id };
}
