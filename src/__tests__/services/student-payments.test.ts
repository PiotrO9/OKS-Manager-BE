import { updateStudentPaymentBodySchema } from '../../lib/validation/studentSchemas';
import { PaymentStatus, Role } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
	createStudentPaymentForManager,
	listPaymentsForCurrentUser,
	listStudentPayments,
	markStudentPaymentPaidForManager,
	updateStudentPaymentForManager,
} from '../../services/students.service';

const { prismaMock } = vi.hoisted(() => ({
	prismaMock: {
		$transaction: vi.fn(),
		$queryRaw: vi.fn(),
		studentSchool: { findMany: vi.fn() },
		courseParticipant: {
			findFirst: vi.fn(),
			findMany: vi.fn(),
		},
		drivingSchool: {
			findFirst: vi.fn(),
		},
		instructorSchool: {
			findFirst: vi.fn(),
		},
		studentProfile: {
			findFirst: vi.fn(),
		},
		payment: {
			findFirst: vi.fn(),
			create: vi.fn(),
			updateMany: vi.fn(),
		},
	},
}));

vi.mock('../../lib/prisma', () => ({
	getPrisma: () => prismaMock,
}));

const actorId = '11111111-1111-4111-8111-111111111111';
const studentUserId = '22222222-2222-4222-8222-222222222222';
const studentProfileId = '33333333-3333-4333-8333-333333333333';
const schoolId = '44444444-4444-4444-8444-444444444444';
const paymentPlanId = '66666666-6666-4666-8666-666666666666';
const paymentId = '77777777-7777-4777-8777-777777777777';

const enrollmentId = '88888888-8888-4888-8888-888888888888';

function amount(value: string) {
	return { toString: () => value };
}

function courseParticipantRow() {
	return {
		course: {
			id: '55555555-5555-4555-8555-555555555555',
			name: 'Kurs B',
			paymentPlans: [
				{
					id: paymentPlanId,
					currency: 'PLN',
					payments: [
						{
							id: 'paid-latest',
							courseParticipantId: 'participant-1',
							amount: amount('1200.00'),
							status: PaymentStatus.PAID,
							dueDate: new Date('2026-06-10T00:00:00.000Z'),
							paidAt: new Date('2026-06-20T12:00:00.000Z'),
							method: 'transfer',
							createdAt: new Date('2026-06-01T08:00:00.000Z'),
						},
						{
							id: 'pending-middle',
							courseParticipantId: 'participant-1',
							amount: amount('500.00'),
							status: PaymentStatus.PENDING,
							dueDate: new Date('2026-06-15T00:00:00.000Z'),
							paidAt: null,
							method: null,
							createdAt: new Date('2026-06-01T08:00:00.000Z'),
						},
						{
							id: 'failed-oldest',
							courseParticipantId: 'participant-1',
							amount: amount('300.00'),
							status: PaymentStatus.FAILED,
							dueDate: null,
							paidAt: null,
							method: null,
							createdAt: new Date('2026-06-05T08:00:00.000Z'),
						},
					],
				},
			],
		},
	};
}

describe('student payments service', () => {
	beforeEach(() => {
		vi.resetAllMocks();
		prismaMock.$transaction.mockImplementation(async (callback) =>
			callback(prismaMock),
		);
		prismaMock.studentSchool.findMany.mockResolvedValue([{ schoolId }]);
		prismaMock.drivingSchool.findFirst.mockResolvedValue({ id: schoolId });
		prismaMock.instructorSchool.findFirst.mockResolvedValue({
			id: 'link-1',
		});
		prismaMock.studentProfile.findFirst.mockResolvedValue({
			id: studentProfileId,
		});
		prismaMock.courseParticipant.findMany.mockResolvedValue([]);
		prismaMock.courseParticipant.findFirst.mockResolvedValue({
			id: enrollmentId,
			course: { schoolId },
		});
		prismaMock.payment.create.mockResolvedValue({ id: paymentId });
		prismaMock.payment.updateMany.mockResolvedValue({ count: 1 });
	});

	it('returns student payments sorted newest first with UI statuses', async () => {
		prismaMock.courseParticipant.findMany.mockResolvedValue([
			courseParticipantRow(),
		]);

		const result = await listStudentPayments(
			actorId,
			Role.MANAGER,
			studentUserId,
			{ schoolId },
		);

		expect(result.payments).toEqual([
			{
				id: 'paid-latest',
				unassigned: false,
				courseId: '55555555-5555-4555-8555-555555555555',
				courseName: 'Kurs B',
				paymentPlanId: '66666666-6666-4666-8666-666666666666',
				amount: '1200.00',
				currency: 'PLN',
				status: 'PAID',
				date: '2026-06-20T12:00:00.000Z',
				dueDate: '2026-06-10T00:00:00.000Z',
				paidAt: '2026-06-20T12:00:00.000Z',
				method: 'transfer',
			},
			{
				id: 'pending-middle',
				unassigned: false,
				courseId: '55555555-5555-4555-8555-555555555555',
				courseName: 'Kurs B',
				paymentPlanId: '66666666-6666-4666-8666-666666666666',
				amount: '500.00',
				currency: 'PLN',
				status: 'UNPAID',
				date: '2026-06-15T00:00:00.000Z',
				dueDate: '2026-06-15T00:00:00.000Z',
				paidAt: null,
				method: null,
			},
			{
				id: 'failed-oldest',
				unassigned: false,
				courseId: '55555555-5555-4555-8555-555555555555',
				courseName: 'Kurs B',
				paymentPlanId: '66666666-6666-4666-8666-666666666666',
				amount: '300.00',
				currency: 'PLN',
				status: 'UNPAID',
				date: '2026-06-05T08:00:00.000Z',
				dueDate: null,
				paidAt: null,
				method: null,
			},
		]);
		expect(result.paymentPlans).toEqual([
			{
				id: paymentPlanId,
				courseId: '55555555-5555-4555-8555-555555555555',
				courseName: 'Kurs B',
				currency: 'PLN',
			},
		]);
		expect(result.summary).toMatchObject({
			paidAmount: '1200.00',
			unpaidAmount: '800.00',
			currency: 'PLN',
		});
	});

	it('returns an empty payment list when student has no course payments', async () => {
		await expect(
			listStudentPayments(actorId, Role.STUDENT, actorId, {}),
		).resolves.toEqual({
			payments: [],
			paymentPlans: [],
			summary: {
				paidAmount: '0.00',
				unpaidAmount: '0.00',
				overdueAmount: '0.00',
				overdueCount: 0,
				nextDueDate: null,
				currency: 'PLN',
			},
		});
	});

	it('keeps plan currencies separate when there is no past-due installment', async () => {
		const row = courseParticipantRow();
		const plan = row.course.paymentPlans[0]!;
		plan.payments = plan.payments.filter(
			(payment) => payment.status === PaymentStatus.PAID,
		);
		row.course.paymentPlans.push({
			id: 'euro-plan',
			currency: 'EUR',
			payments: [],
		});
		prismaMock.courseParticipant.findMany.mockResolvedValue([row]);
		const { summary } = await listStudentPayments(
			actorId,
			Role.MANAGER,
			studentUserId,
			{ schoolId },
		);
		expect(summary.schoolOverdue).toEqual([
			{ amount: '0.00', currency: 'EUR' },
			{ amount: '0.00', currency: 'PLN' },
		]);
		expect(summary.byCurrency).toEqual([
			expect.objectContaining({ paidAmount: '0.00', currency: 'EUR' }),
			expect.objectContaining({ paidAmount: '1200.00', currency: 'PLN' }),
		]);
	});

	it('reports confirmed overdue installments separately in each currency', async () => {
		const row = courseParticipantRow();
		const plan = row.course.paymentPlans[0]!;
		const overdue = {
			...plan.payments.find(
				(payment) => payment.status === PaymentStatus.PENDING,
			)!,
			dueDate: new Date('2000-01-01'),
		};
		plan.payments = [overdue];
		row.course.paymentPlans.push({
			...plan,
			id: 'euro-plan',
			currency: 'EUR',
			payments: [
				{ ...overdue, id: 'euro-installment', amount: amount('10.50') },
			],
		});
		prismaMock.courseParticipant.findMany.mockResolvedValue([row]);
		const { summary } = await listStudentPayments(
			actorId,
			Role.MANAGER,
			studentUserId,
			{ schoolId },
		);
		expect(summary.schoolOverdue).toEqual([
			{ amount: '10.50', currency: 'EUR' },
			{ amount: '500.00', currency: 'PLN' },
		]);
	});

	it('returns empty payments for non-student roles on /me/payments helper', async () => {
		await expect(
			listPaymentsForCurrentUser(actorId, Role.MANAGER),
		).resolves.toEqual({
			payments: [],
			paymentPlans: [],
			summary: {
				paidAmount: '0.00',
				unpaidAmount: '0.00',
				overdueAmount: '0.00',
				overdueCount: 0,
				nextDueDate: null,
				currency: 'PLN',
			},
		});

		expect(prismaMock.courseParticipant.findMany).not.toHaveBeenCalled();
	});

	it('returns a scoped plan even before the first payment exists', async () => {
		const row = courseParticipantRow();
		row.course.paymentPlans[0]!.payments = [];
		prismaMock.courseParticipant.findMany.mockResolvedValue([row]);

		const result = await listStudentPayments(
			actorId,
			Role.MANAGER,
			studentUserId,
			{ schoolId },
		);

		expect(result.payments).toEqual([]);
		expect(result.paymentPlans).toEqual([
			{
				id: paymentPlanId,
				courseId: row.course.id,
				courseName: 'Kurs B',
				currency: 'PLN',
			},
		]);
		expect(prismaMock.courseParticipant.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					studentId: studentProfileId,
					course: { deletedAt: null, schoolId },
				},
			}),
		);
	});

	it('infers the current school for staff payment views', async () => {
		await listStudentPayments(actorId, Role.MANAGER, studentUserId, {});
		expect(prismaMock.studentSchool.findMany).toHaveBeenCalled();
		expect(prismaMock.drivingSchool.findFirst).toHaveBeenCalledWith({
			where: { id: schoolId, ownerId: actorId, deletedAt: null },
			select: { id: true },
		});
	});

	it('rejects manager outside requested school', async () => {
		prismaMock.drivingSchool.findFirst.mockResolvedValue(null);

		await expect(
			listStudentPayments(actorId, Role.MANAGER, studentUserId, {
				schoolId,
			}),
		).rejects.toMatchObject({
			statusCode: 403,
			message: 'Forbidden',
		});

		expect(prismaMock.courseParticipant.findMany).not.toHaveBeenCalled();
	});

	it('filters manager payment query by selected school', async () => {
		await listStudentPayments(actorId, Role.MANAGER, studentUserId, {
			schoolId,
		});

		expect(prismaMock.drivingSchool.findFirst).toHaveBeenCalledWith({
			where: { id: schoolId, ownerId: actorId, deletedAt: null },
			select: { id: true },
		});
		expect(prismaMock.courseParticipant.findMany).toHaveBeenCalledWith(
			expect.objectContaining({
				where: {
					studentId: studentProfileId,
					course: {
						deletedAt: null,
						schoolId,
					},
				},
			}),
		);
	});

	it('allows manager to add a payment to an existing student payment plan', async () => {
		await createStudentPaymentForManager(
			actorId,
			Role.MANAGER,
			studentUserId,
			{
				schoolId,
				paymentPlanId,
				amount: '700.00',
				dueDate: '2026-08-01',
				method: 'cash',
			},
		);

		expect(prismaMock.courseParticipant.findFirst).toHaveBeenCalledWith({
			where: {
				student: { userId: studentUserId, user: { deletedAt: null } },
				course: {
					deletedAt: null,
					paymentPlans: { some: { id: paymentPlanId } },
				},
			},
			select: { id: true, course: { select: { schoolId: true } } },
		});
		expect(prismaMock.payment.create).toHaveBeenCalledWith({
			data: {
				courseParticipantId: enrollmentId,
				paymentPlanId,
				amount: expect.any(Object),
				dueDate: new Date('2026-08-01T00:00:00.000Z'),
				method: 'cash',
				status: 'PENDING',
			},
		});
	});

	it('marks an existing scoped student payment as paid', async () => {
		await markStudentPaymentPaidForManager(
			actorId,
			Role.MANAGER,
			studentUserId,
			paymentId,
			{ schoolId, paidAt: '2026-08-02' },
		);

		expect(prismaMock.courseParticipant.findFirst).toHaveBeenCalledWith({
			where: {
				student: { userId: studentUserId, user: { deletedAt: null } },
				course: {
					deletedAt: null,
					paymentPlans: {
						some: { payments: { some: { id: paymentId } } },
					},
				},
			},
			select: { id: true, course: { select: { schoolId: true } } },
		});
		expect(prismaMock.payment.updateMany).toHaveBeenCalledWith({
			where: {
				id: paymentId,
				courseParticipantId: enrollmentId,
				status: { not: 'PAID' },
			},
			data: {
				status: 'PAID',
				paidAt: new Date('2026-08-02T00:00:00.000Z'),
			},
		});
	});

	it('infers historical payment ownership without consulting current membership', async () => {
		await markStudentPaymentPaidForManager(
			actorId,
			Role.MANAGER,
			studentUserId,
			paymentId,
			{},
		);
		expect(prismaMock.$transaction).toHaveBeenCalledOnce();
		expect(prismaMock.$queryRaw).toHaveBeenCalledOnce();
		expect(prismaMock.studentSchool.findMany).not.toHaveBeenCalled();
		expect(prismaMock.payment.updateMany).toHaveBeenCalledOnce();
	});
	it('claims a legacy installment using a conditional write without changing payment details', async () => {
		const body = updateStudentPaymentBodySchema.parse({
			assignToStudent: true,
		});
		expect(body).toEqual({ assignToStudent: true });
		await updateStudentPaymentForManager(
			actorId,
			Role.MANAGER,
			studentUserId,
			paymentId,
			body,
		);
		expect(prismaMock.payment.updateMany).toHaveBeenCalledWith({
			where: { id: paymentId, courseParticipantId: null },
			data: { courseParticipantId: enrollmentId },
		});
		expect(
			updateStudentPaymentBodySchema.safeParse({
				assignToStudent: true,
				method: 'cash',
			}).success,
		).toBe(false);
		expect(
			updateStudentPaymentBodySchema.safeParse({ assignToStudent: false })
				.success,
		).toBe(false);
	});

	it('rejects a claim if the installment was already assigned', async () => {
		prismaMock.payment.updateMany.mockResolvedValue({ count: 0 });
		await expect(
			updateStudentPaymentForManager(
				actorId,
				Role.MANAGER,
				studentUserId,
				paymentId,
				{ assignToStudent: true },
			),
		).rejects.toMatchObject({ statusCode: 409 });
	});

	it('rejects changing another participant’s or an unassigned installment', async () => {
		prismaMock.payment.updateMany.mockResolvedValue({ count: 0 });
		await expect(
			markStudentPaymentPaidForManager(
				actorId,
				Role.MANAGER,
				studentUserId,
				paymentId,
				{},
			),
		).rejects.toMatchObject({ statusCode: 404 });
	});

	it('rejects a contradictory legacy school before any write', async () => {
		await expect(
			markStudentPaymentPaidForManager(
				actorId,
				Role.MANAGER,
				studentUserId,
				paymentId,
				{ schoolId: actorId },
			),
		).rejects.toMatchObject({ statusCode: 404 });
		expect(prismaMock.payment.updateMany).not.toHaveBeenCalled();
	});
	it('rejects a payment from a course in which the target is not a participant', async () => {
		prismaMock.courseParticipant.findFirst.mockResolvedValue(null);
		await expect(
			markStudentPaymentPaidForManager(
				actorId,
				Role.MANAGER,
				studentUserId,
				paymentId,
				{},
			),
		).rejects.toMatchObject({ statusCode: 404 });
		expect(prismaMock.payment.updateMany).not.toHaveBeenCalled();
	});
	it('rejects an unowned payment school before mutation', async () => {
		prismaMock.drivingSchool.findFirst.mockResolvedValue(null);
		await expect(
			createStudentPaymentForManager(
				actorId,
				Role.MANAGER,
				studentUserId,
				{ paymentPlanId, amount: '10.00' },
			),
		).rejects.toMatchObject({ statusCode: 403 });
		expect(prismaMock.payment.create).not.toHaveBeenCalled();
	});
	it.each([Role.ADMIN, Role.INSTRUCTOR, Role.STUDENT])(
		'preserves mutation denial for %s',
		async (role) => {
			await expect(
				markStudentPaymentPaidForManager(
					actorId,
					role,
					studentUserId,
					paymentId,
					{},
				),
			).rejects.toMatchObject({ statusCode: 403 });
			expect(prismaMock.$transaction).not.toHaveBeenCalled();
		},
	);
	it.each([{ links: [] }, { links: [{ schoolId }, { schoolId: actorId }] }])(
		'rejects absent or ambiguous current membership',
		async ({ links }) => {
			prismaMock.studentSchool.findMany.mockResolvedValue(links);
			await expect(
				listStudentPayments(actorId, Role.MANAGER, studentUserId, {}),
			).rejects.toMatchObject({ statusCode: links.length ? 409 : 404 });
			expect(
				prismaMock.courseParticipant.findMany,
			).not.toHaveBeenCalled();
		},
	);
});
