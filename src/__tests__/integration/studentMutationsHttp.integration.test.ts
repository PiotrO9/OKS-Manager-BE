import { CourseKind, CourseParticipantStatus, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const ids = vi.hoisted(() => ({
	admin: globalThis.crypto.randomUUID(),
	manager: globalThis.crypto.randomUUID(),
	otherManager: globalThis.crypto.randomUUID(),
	instructorUser: globalThis.crypto.randomUUID(),
	instructorProfile: globalThis.crypto.randomUUID(),
	studentUser: globalThis.crypto.randomUUID(),
	studentProfile: globalThis.crypto.randomUUID(),
	otherStudentUser: globalThis.crypto.randomUUID(),
	otherStudentProfile: globalThis.crypto.randomUUID(),
	inactiveUser: globalThis.crypto.randomUUID(),
	inactiveProfile: globalThis.crypto.randomUUID(),
	deletedUser: globalThis.crypto.randomUUID(),
	deletedProfile: globalThis.crypto.randomUUID(),
	noProfileUser: globalThis.crypto.randomUUID(),
	school: globalThis.crypto.randomUUID(),
	otherSchool: globalThis.crypto.randomUUID(),
	courseType: globalThis.crypto.randomUUID(),
	course: globalThis.crypto.randomUUID(),
	currentUser: '',
}));
const actorSessionIds = new Map<string, string>(
	[
		ids.admin,
		ids.manager,
		ids.otherManager,
		ids.instructorUser,
		ids.studentUser,
		ids.otherStudentUser,
	].map((userId) => [userId, randomUUID()]),
);

function actorToken(actorId: string): string {
	const sessionId = actorSessionIds.get(actorId);
	if (!sessionId) throw new Error('Missing integration account session');
	return `header.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString('base64url')}.signature`;
}

vi.mock('../../lib/supabase', () => ({
	getSupabaseClient: () => ({
		auth: {
			getClaims: async () => ({
				data: { claims: { sub: ids.currentUser } },
				error: null,
			}),
		},
	}),
}));

import { createApp } from '../../app';
import { getPrisma } from '../../lib/prisma';

const prisma = getPrisma();
let server: Server;
let baseUrl: string;

type ApiResult = {
	success: boolean;
	data?: Record<string, unknown>;
	error?: string;
};

async function request(
	actorId: string,
	method: 'GET' | 'PATCH' | 'POST',
	path: string,
	body: Record<string, unknown>,
): Promise<{ status: number; result: ApiResult }> {
	ids.currentUser = actorId;
	const response = await fetch(`${baseUrl}${path}`, {
		method,
		headers: {
			authorization: `Bearer ${actorToken(actorId)}`,
			'content-type': 'application/json',
		},
		body: method === 'GET' ? undefined : JSON.stringify(body),
	});
	return {
		status: response.status,
		result: (await response.json()) as ApiResult,
	};
}

const cases = [
	{
		name: 'notes',
		method: 'PATCH' as const,
		path: (id: string) => `/students/${id}`,
		body: { expectedNotes: null, notes: 'QA-04 note' },
	},
	{
		name: 'PKK',
		method: 'PATCH' as const,
		path: (id: string) => `/students/${id}/pkk`,
		body: { pkkNumber: '12345678901234567890' },
	},
	{
		name: 'school',
		method: 'PATCH' as const,
		path: (id: string) => `/students/${id}/driving-school`,
		body: { schoolId: ids.school },
	},
	{
		name: 'course enrollment',
		method: 'POST' as const,
		path: (id: string) => `/students/${id}/courses`,
		body: { courseId: ids.course },
	},
	{
		name: 'participant status',
		method: 'PATCH' as const,
		path: (id: string) => `/students/${id}/courses/${ids.course}/status`,
		body: { status: CourseParticipantStatus.FINISHED },
	},
];

describe('QA-04 student mutations over HTTP and PostgreSQL', () => {
	beforeAll(async () => {
		const suffix = randomUUID();
		await prisma.user.createMany({
			data: [
				{
					id: ids.admin,
					firstName: 'QA',
					lastName: 'Admin',
					email: `qa04-admin-${suffix}@example.test`,
					role: Role.ADMIN,
				},
				{
					id: ids.manager,
					firstName: 'QA',
					lastName: 'Manager',
					email: `qa04-manager-${suffix}@example.test`,
					role: Role.MANAGER,
				},
				{
					id: ids.otherManager,
					firstName: 'QA',
					lastName: 'Other',
					email: `qa04-other-manager-${suffix}@example.test`,
					role: Role.MANAGER,
				},
				{
					id: ids.instructorUser,
					firstName: 'QA',
					lastName: 'Instructor',
					email: `qa04-instructor-${suffix}@example.test`,
					role: Role.INSTRUCTOR,
				},
				{
					id: ids.studentUser,
					firstName: 'QA',
					lastName: 'Student',
					email: `qa04-student-${suffix}@example.test`,
					role: Role.STUDENT,
				},
				{
					id: ids.otherStudentUser,
					firstName: 'QA',
					lastName: 'OtherStudent',
					email: `qa04-other-student-${suffix}@example.test`,
					role: Role.STUDENT,
				},
				{
					id: ids.inactiveUser,
					firstName: 'QA',
					lastName: 'Inactive',
					email: `qa04-inactive-${suffix}@example.test`,
					role: Role.STUDENT,
					isActive: false,
				},
				{
					id: ids.deletedUser,
					firstName: 'QA',
					lastName: 'Deleted',
					email: `qa04-deleted-${suffix}@example.test`,
					role: Role.STUDENT,
					deletedAt: new Date(),
				},
				{
					id: ids.noProfileUser,
					firstName: 'QA',
					lastName: 'NoProfile',
					email: `qa04-no-profile-${suffix}@example.test`,
					role: Role.STUDENT,
				},
			],
		});
		await prisma.accountSession.createMany({
			data: Array.from(actorSessionIds, ([userId, sessionId]) => ({
				userId,
				sessionId,
			})),
		});
		await prisma.drivingSchool.createMany({
			data: [
				{
					id: ids.school,
					name: `QA-04 school ${suffix}`,
					ownerId: ids.manager,
				},
				{
					id: ids.otherSchool,
					name: `QA-04 other school ${suffix}`,
					ownerId: ids.otherManager,
				},
			],
		});
		await prisma.studentProfile.createMany({
			data: [
				{ id: ids.studentProfile, userId: ids.studentUser },
				{
					id: ids.otherStudentProfile,
					userId: ids.otherStudentUser,
					pkkNumber: '99999999999999999999',
				},
				{ id: ids.inactiveProfile, userId: ids.inactiveUser },
				{ id: ids.deletedProfile, userId: ids.deletedUser },
			],
		});
		await prisma.instructorProfile.create({
			data: {
				id: ids.instructorProfile,
				userId: ids.instructorUser,
				licenseNumber: `QA04-${suffix}`,
			},
		});
		await prisma.instructorSchool.create({
			data: { instructorId: ids.instructorProfile, schoolId: ids.school },
		});
		await prisma.studentSchool.create({
			data: { studentId: ids.studentProfile, schoolId: ids.school },
		});
		await prisma.courseType.create({
			data: {
				id: ids.courseType,
				code: `QA04-${suffix}`,
				name: 'QA-04 type',
			},
		});
		await prisma.course.create({
			data: {
				id: ids.course,
				schoolId: ids.school,
				courseTypeId: ids.courseType,
				name: 'QA-04 course',
				category: 'B',
				kind: CourseKind.THEORY_GROUP,
				totalHours: 30,
			},
		});
		server = createApp().listen(0, '127.0.0.1');
		await new Promise<void>((resolve, reject) => {
			server.once('listening', resolve);
			server.once('error', reject);
		});
		baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});

	afterAll(async () => {
		if (server)
			await new Promise<void>((resolve, reject) =>
				server.close((error) => (error ? reject(error) : resolve())),
			);
		await prisma.paymentPlan.deleteMany({
			where: { courseId: ids.course },
		});
		await prisma.courseParticipant.deleteMany({
			where: { courseId: ids.course },
		});
		await prisma.course.deleteMany({ where: { id: ids.course } });
		await prisma.courseType.deleteMany({ where: { id: ids.courseType } });
		await prisma.studentSchool.deleteMany({
			where: { studentId: ids.studentProfile },
		});
		await prisma.instructorSchool.deleteMany({
			where: { instructorId: ids.instructorProfile },
		});
		await prisma.instructorProfile.deleteMany({
			where: { id: ids.instructorProfile },
		});
		await prisma.studentProfile.deleteMany({
			where: {
				id: {
					in: [
						ids.studentProfile,
						ids.otherStudentProfile,
						ids.inactiveProfile,
						ids.deletedProfile,
					],
				},
			},
		});
		await prisma.drivingSchool.deleteMany({
			where: { id: { in: [ids.school, ids.otherSchool] } },
		});
		await prisma.user.deleteMany({
			where: {
				id: {
					in: [
						ids.admin,
						ids.manager,
						ids.otherManager,
						ids.instructorUser,
						ids.studentUser,
						ids.otherStudentUser,
						ids.inactiveUser,
						ids.deletedUser,
						ids.noProfileUser,
					],
				},
			},
		});
		await prisma.$disconnect();
	});

	it('returns the profile phone only to a manager of this school', async () => {
		const path = '/instructors?schoolId=' + ids.school;
		try {
			for (const phone of ['+48 500 100 200', null]) {
				await prisma.user.update({
					where: { id: ids.instructorUser },
					data: { phone },
				});
				const list = await request(ids.manager, 'GET', path, {});
				expect(list.status).toBe(200);
				expect(list.result.data?.instructors).toEqual([
					expect.objectContaining({
						id: ids.instructorProfile,
						phone,
					}),
				]);
				const detail = await request(
					ids.manager,
					'GET',
					'/instructors/' + ids.instructorProfile,
					{},
				);
				expect(detail.result.data).toMatchObject({ phone });
				expect(
					(await request(ids.otherManager, 'GET', path, {})).status,
				).toBe(403);
			}
		} finally {
			await prisma.user.update({
				where: { id: ids.instructorUser },
				data: { phone: null },
			});
		}
	});

	it('removes only cancelled lessons from both archive lists', async () => {
		const lessonIds = [crypto.randomUUID(), crypto.randomUUID()];
		const vehicle = await prisma.vehicle.create({
			data: {
				schoolId: ids.school,
				name: 'Toyota',
				registrationNumber: 'QA' + ids.course.slice(0, 6),
			},
		});
		try {
			await prisma.lesson.createMany({
				data: lessonIds.map((id, index) => ({
					id,
					vehicleId: vehicle.id,
					courseId: ids.course,
					studentId: ids.studentProfile,
					instructorId: ids.instructorProfile,
					lessonType: 'PRACTICE' as const,
					startTime: new Date(Date.UTC(2099, 0, 1, index)),
					endTime: new Date(Date.UTC(2099, 0, 1, index + 1)),
				})),
			});
			for (let cancelled = 0; cancelled <= 2; cancelled++) {
				if (cancelled > 0)
					await prisma.lesson.update({
						where: { id: lessonIds[cancelled - 1] },
						data: { status: 'CANCELLED', cancelledAt: new Date() },
					});
				for (const userId of [ids.studentUser, ids.instructorUser]) {
					const path = '/manager/accounts/' + userId;
					const response = await request(
						ids.manager,
						'GET',
						path + '/archive-obligations',
						{},
					);
					expect(response.status).toBe(200);
					expect(response.result.data).toHaveLength(2 - cancelled);
					for (const id of lessonIds.slice(cancelled))
						expect(response.result.data).toContainEqual(
							expect.objectContaining({ id, type: 'LESSON' }),
						);
					const archive = await request(
						ids.manager,
						'POST',
						path + '/archive',
						{},
					);
					expect(archive.status).toBe(cancelled < 2 ? 409 : 200);
					if (cancelled === 2)
						expect(archive.result.data).toMatchObject({
							archived: true,
						});
				}
			}
		} finally {
			const targets = { in: [ids.studentUser, ids.instructorUser] };
			await prisma.accountAction.deleteMany({
				where: { targetId: targets, schoolId: ids.school },
			});
			await prisma.user.updateMany({
				where: { id: targets },
				data: { isActive: true, deletedAt: null },
			});
			await prisma.accountSession.updateMany({
				where: { userId: targets },
				data: { revokedAt: null },
			});
			await prisma.lesson.deleteMany({
				where: { id: { in: lessonIds } },
			});
			await prisma.vehicle.delete({ where: { id: vehicle.id } });
		}
	});

	for (const operation of cases.filter(
		(item) => item.name !== 'participant status',
	)) {
		it(`${operation.name} preserves student error precedence`, async () => {
			for (const [target, status, error] of [
				[randomUUID(), 404, 'User not found'],
				[ids.deletedUser, 404, 'User not found'],
				[ids.inactiveUser, 403, 'Account is disabled'],
				[ids.manager, 400, 'User is not a student'],
				[ids.noProfileUser, 400, 'User is not a student'],
			] as const) {
				const response = await request(
					ids.manager,
					operation.method,
					operation.path(target),
					operation.body,
				);
				expect(response.status).toBe(status);
				expect(response.result).toMatchObject({
					success: false,
					error,
				});
			}
		});
	}

	it('rejects stale renames and keeps instructor edits in either order', async () => {
		const patch = (body: Record<string, unknown>) =>
			request(ids.manager, 'PATCH', '/courses/' + ids.course, body);
		const read = () =>
			prisma.course.findUniqueOrThrow({ where: { id: ids.course } });
		await prisma.instructorProfile.update({
			where: { id: ids.instructorProfile },
			data: { qualifiedCourseTypes: { connect: { id: ids.courseType } } },
		});
		const expectedName = (await read()).name;
		expect((await patch({ name: 'A', expectedName })).status).toBe(200);
		expect(
			(
				await patch({
					name: 'B',
					expectedName,
					instructorId: ids.instructorProfile,
				})
			).status,
		).toBe(409);
		expect(await read()).toMatchObject({ name: 'A', instructorId: null });
		expect((await patch({ name: 'B' })).status).toBe(400);
		expect(
			(await patch({ instructorId: ids.instructorProfile })).status,
		).toBe(200);
		expect(await read()).toMatchObject({
			name: 'A',
			instructorId: ids.instructorProfile,
		});
		expect((await patch({ expectedName: 'A', name: 'B' })).status).toBe(
			200,
		);
		expect(await read()).toMatchObject({
			name: 'B',
			instructorId: ids.instructorProfile,
		});
		expect((await patch({ instructorId: null })).status).toBe(200);
		expect(await read()).toMatchObject({ name: 'B', instructorId: null });
	});

	it('prevents a stale note overwrite and allows reconciliation', async () => {
		const path = '/students/' + ids.studentUser;
		const save = (expectedNotes: string | null, notes: string | null) =>
			request(ids.manager, 'PATCH', path, { expectedNotes, notes });
		const read = async () =>
			(
				await prisma.studentProfile.findUniqueOrThrow({
					where: { id: ids.studentProfile },
				})
			).notes;
		const first = 'Pierwsza linia\nDruga linia';
		expect((await save(null, first)).status).toBe(200);
		expect((await save(null, 'Inny wpis')).status).toBe(409);
		expect(await read()).toBe(first);
		expect((await save(first, first + ' / Inny wpis')).status).toBe(200);
		expect(await read()).toBe(first + ' / Inny wpis');
		expect((await save(first + ' / Inny wpis', null)).status).toBe(200);
	});
	it('notes and PKK use userId in HTTP and persist through the student profile', async () => {
		const notes = await request(
			ids.instructorUser,
			'PATCH',
			`/students/${ids.studentUser}`,
			{ expectedNotes: null, notes: 'QA-04 persisted' },
		);
		expect(notes.status).toBe(200);
		expect(notes.result.data).toMatchObject({
			userId: ids.studentUser,
			notes: 'QA-04 persisted',
		});
		const pkk = await request(
			ids.manager,
			'PATCH',
			`/students/${ids.studentUser}/pkk`,
			{ pkkNumber: '12345678901234567890' },
		);
		expect(pkk.status).toBe(200);
		expect(pkk.result.data).toMatchObject({
			userId: ids.studentUser,
			pkkNumber: '12345678901234567890',
		});
		const persisted = await prisma.studentProfile.findUniqueOrThrow({
			where: { id: ids.studentProfile },
		});
		expect(persisted).toMatchObject({
			userId: ids.studentUser,
			notes: 'QA-04 persisted',
			pkkNumber: '12345678901234567890',
		});
		const duplicate = await request(
			ids.admin,
			'PATCH',
			`/students/${ids.studentUser}/pkk`,
			{ pkkNumber: '99999999999999999999' },
		);
		expect(duplicate).toMatchObject({
			status: 409,
			result: { success: false, error: 'PKK number already in use' },
		});
		expect(
			(
				await prisma.studentProfile.findUniqueOrThrow({
					where: { id: ids.studentProfile },
				})
			).pkkNumber,
		).toBe('12345678901234567890');
	});

	it('enrolls by profileId, rejects duplicates, and updates participant status', async () => {
		const enrolled = await request(
			ids.manager,
			'POST',
			`/students/${ids.studentUser}/courses`,
			{ courseId: ids.course },
		);
		expect(enrolled.status).toBe(200);
		expect(
			(enrolled.result.data?.participant as Record<string, unknown>)
				.studentId,
		).toBe(ids.studentProfile);
		const duplicate = await request(
			ids.instructorUser,
			'POST',
			`/students/${ids.studentUser}/courses`,
			{ courseId: ids.course },
		);
		expect(duplicate).toMatchObject({
			status: 409,
			result: {
				success: false,
				error: 'Student is already enrolled in this course',
			},
		});
		const updated = await request(
			ids.instructorUser,
			'PATCH',
			`/students/${ids.studentUser}/courses/${ids.course}/status`,
			{ status: 'FINISHED' },
		);
		expect(updated.status).toBe(200);
		expect(updated.result.data?.participant).toMatchObject({
			studentId: ids.studentProfile,
			status: 'FINISHED',
		});
		expect(
			(
				await prisma.courseParticipant.findFirstOrThrow({
					where: {
						courseId: ids.course,
						studentId: ids.studentProfile,
					},
				})
			).status,
		).toBe(CourseParticipantStatus.FINISHED);
		for (const method of ['POST', 'PATCH'] as const) {
			const path =
				method === 'POST'
					? `/students/${ids.studentUser}/courses`
					: `/students/${ids.studentUser}/courses/${ids.course}/status`;
			const body =
				method === 'POST'
					? { courseId: ids.course }
					: { status: 'ACTIVE' };
			const denied = await request(ids.admin, method, path, body);
			expect(denied.status).toBe(403);
		}
		const adminBeforeStudentLookup = await request(
			ids.admin,
			'POST',
			`/students/${randomUUID()}/courses`,
			{ courseId: ids.course },
		);
		expect(adminBeforeStudentLookup.status).toBe(403);
	});

	it('enforces role and school boundaries before changing data', async () => {
		for (const operation of cases) {
			const student = await request(
				ids.studentUser,
				operation.method,
				operation.path(ids.studentUser),
				operation.body,
			);
			expect(student.status).toBe(403);
			const outsider = await request(
				ids.otherManager,
				operation.method,
				operation.path(ids.studentUser),
				operation.body,
			);
			expect(outsider.status).toBe(403);
		}
		const instructorSchool = await request(
			ids.instructorUser,
			'PATCH',
			`/students/${ids.studentUser}/driving-school`,
			{ schoolId: ids.school },
		);
		expect(instructorSchool.status).toBe(403);
		const invalid = await request(
			ids.manager,
			'PATCH',
			'/students/not-a-uuid/pkk',
			{ pkkNumber: '12345678901234567890' },
		);
		expect(invalid.status).toBe(400);
		const unchangedProfile = await prisma.studentProfile.findUniqueOrThrow({
			where: { id: ids.studentProfile },
		});
		expect(unchangedProfile).toMatchObject({
			notes: 'QA-04 persisted',
			pkkNumber: '12345678901234567890',
		});
		expect(
			(
				await prisma.courseParticipant.findFirstOrThrow({
					where: {
						courseId: ids.course,
						studentId: ids.studentProfile,
					},
				})
			).status,
		).toBe(CourseParticipantStatus.FINISHED);
		expect(
			(
				await prisma.studentSchool.findFirstOrThrow({
					where: { studentId: ids.studentProfile },
				})
			).schoolId,
		).toBe(ids.school);
	});

	it('serves resource reads without schoolId and rejects foreign callers and malformed scope', async () => {
		const paths = [
			'/students/' + ids.studentUser + '/process-status',
			'/students/' + ids.studentUser + '/payments',
			'/schedule?studentId=' +
				ids.studentProfile +
				'&dateFrom=2026-10-01&dateTo=2026-10-07',
			'/students?courseId=' + ids.course,
			'/instructors/' + ids.instructorProfile + '/ratings',
			'/manager/accounts/' + ids.studentUser,
			'/manager/accounts/' + ids.studentUser + '/archive-obligations',
		];
		for (const path of paths) {
			expect(
				(await request(ids.manager, 'GET', path, {})).status,
				path,
			).toBe(200);
			expect([403, 404]).toContain(
				(await request(ids.otherManager, 'GET', path, {})).status,
			);
			expect(
				(
					await request(
						ids.manager,
						'GET',
						path +
							(path.includes('?') ? '&' : '?') +
							'schoolId=invalid',
						{},
					)
				).status,
				path,
			).toBe(400);
		}
		expect(
			(await request(ids.manager, 'GET', '/students', {})).status,
		).toBe(400);
		expect(
			(await request(ids.manager, 'GET', '/manager/accounts', {})).status,
		).toBe(400);
		// Account reads include archived users and still infer the membership.
		await prisma.studentSchool.create({
			data: { studentId: ids.deletedProfile, schoolId: ids.school },
		});
		try {
			expect(
				(
					await request(
						ids.manager,
						'GET',
						'/manager/accounts/' + ids.deletedUser,
						{},
					)
				).status,
			).toBe(200);
		} finally {
			await prisma.studentSchool.deleteMany({
				where: { studentId: ids.deletedProfile },
			});
		}
	});

	it('allows admin to reassign a student school using userId', async () => {
		const moved = await request(
			ids.admin,
			'PATCH',
			`/students/${ids.studentUser}/driving-school`,
			{ schoolId: ids.otherSchool },
		);
		expect(moved.status).toBe(200);
		expect(moved.result.data).toMatchObject({
			userId: ids.studentUser,
			drivingSchool: { id: ids.otherSchool },
		});
		const relation = await prisma.studentSchool.findFirstOrThrow({
			where: { studentId: ids.studentProfile },
		});
		expect(relation.schoolId).toBe(ids.otherSchool);
	});
	it('attributes an overdue installment only to its confirmed owner on a shared course', async () => {
		const sharedCourse = await prisma.course.create({
			data: {
				schoolId: ids.school,
				courseTypeId: ids.courseType,
				name: 'Shared payment plan',
				category: 'B',
				kind: CourseKind.THEORY_GROUP,
				totalHours: 30,
				participants: {
					create: [ids.studentProfile, ids.otherStudentProfile].map(
						(studentId) => ({ studentId }),
					),
				},
				paymentPlans: {
					create: {
						currency: 'EUR',
						type: 'FULL',
						totalAmount: '300.00',
						payments: {
							create: {
								amount: '300.00',
								dueDate: new Date('2000-01-01'),
							},
						},
					},
				},
			},
			include: { paymentPlans: { include: { payments: true } } },
		});
		const installment = sharedCourse.paymentPlans[0]!.payments[0]!;
		const annaPath = '/students/' + ids.studentUser + '/payments';
		const janPath = '/students/' + ids.otherStudentUser + '/payments';
		async function schoolBalance(path: string, expected: string | null) {
			const response = await request(
				ids.manager,
				'GET',
				path + '?schoolId=' + ids.school,
				{},
			);
			expect(response.status).toBe(200);
			expect(response.result.data?.summary).toMatchObject({
				schoolOverdue:
					expected === null
						? null
						: [{ amount: expected, currency: 'EUR' }],
				byCurrency: expect.arrayContaining([
					expect.objectContaining({
						currency: 'EUR',
						overdueAmount: expected ?? '0.00',
					}),
				]),
			});
			const compact = await request(
				ids.manager,
				'GET',
				path + '?schoolId=' + ids.school + '&view=summary',
				{},
			);
			expect(compact.status).toBe(200);
			expect(compact.result.data).toEqual({
				summary: {
					schoolOverdue:
						expected === null
							? null
							: [{ amount: expected, currency: 'EUR' }],
				},
			});
			return response.result.data?.payments;
		}
		try {
			for (const path of [annaPath, janPath]) {
				expect(await schoolBalance(path, null)).toEqual([
					expect.objectContaining({
						id: installment.id,
						unassigned: true,
					}),
				]);
			}
			const ownPayments = async (actor: string, path: string) => {
				const response = await request(actor, 'GET', path, {});
				expect(response.status).toBe(200);
				return response.result.data?.payments;
			};
			expect(await ownPayments(ids.studentUser, annaPath)).toEqual([]);
			const claimed = await request(
				ids.manager,
				'PATCH',
				annaPath + '/' + installment.id,
				{ assignToStudent: true },
			);
			expect(claimed.status).toBe(200);
			expect(await schoolBalance(annaPath, '300.00')).toEqual([
				expect.objectContaining({
					id: installment.id,
					unassigned: false,
				}),
			]);
			expect(await schoolBalance(janPath, '0.00')).toEqual([]);
			const wrongOwnerUpdate = await request(
				ids.manager,
				'PATCH',
				janPath + '/' + installment.id + '/mark-paid',
				{},
			);
			expect(wrongOwnerUpdate.status).toBe(404);
			expect(await ownPayments(ids.otherStudentUser, janPath)).toEqual(
				[],
			);
			expect(await ownPayments(ids.studentUser, annaPath)).toEqual([
				expect.objectContaining({ id: installment.id }),
			]);
			const paid = await request(
				ids.manager,
				'PATCH',
				annaPath + '/' + installment.id + '/mark-paid',
				{},
			);
			expect(paid.status).toBe(200);
			await schoolBalance(annaPath, '0.00');
			const added = await request(ids.manager, 'POST', janPath, {
				paymentPlanId: sharedCourse.paymentPlans[0]!.id,
				amount: '55.00',
				dueDate: '2000-01-01',
			});
			expect(added.status).toBe(201);
			expect(await schoolBalance(janPath, '55.00')).toEqual([
				expect.objectContaining({ amount: '55', unassigned: false }),
			]);
			await schoolBalance(annaPath, '0.00');
		} finally {
			await prisma.paymentPlan.deleteMany({
				where: { courseId: sharedCourse.id },
			});
			await prisma.course.delete({ where: { id: sharedCourse.id } });
		}
	});

	it('mutates historical payments by course ownership after transfer, preserving legacy scope checks', async () => {
		const plan = await prisma.paymentPlan.create({
			data: { courseId: ids.course, totalAmount: '100.00', type: 'FULL' },
		});
		const path = '/students/' + ids.studentUser + '/payments';
		const created = await request(ids.manager, 'POST', path, {
			paymentPlanId: plan.id,
			amount: '10.00',
		});
		expect(created.status).toBe(201);
		const payment = await prisma.payment.findFirstOrThrow({
			where: { paymentPlanId: plan.id },
		});
		expect(
			(
				await request(
					ids.otherManager,
					'PATCH',
					path + '/' + payment.id + '/mark-paid',
					{},
				)
			).status,
		).toBe(403);
		expect(
			(
				await request(
					ids.manager,
					'PATCH',
					path + '/' + payment.id + '/mark-paid',
					{ schoolId: ids.otherSchool },
				)
			).status,
		).toBe(404);
		expect(
			(
				await request(
					ids.manager,
					'PATCH',
					'/students/' +
						ids.otherStudentUser +
						'/payments/' +
						payment.id +
						'/mark-paid',
					{},
				)
			).status,
		).toBe(404);
		expect(
			(
				await prisma.payment.findUniqueOrThrow({
					where: { id: payment.id },
				})
			).status,
		).toBe('PENDING');
		const paidDates = ['2026-01-15', '2026-01-16'];
		const results = await Promise.all(
			paidDates.map((paidAt) =>
				request(
					ids.manager,
					'PATCH',
					path + '/' + payment.id + '/mark-paid',
					{ paidAt },
				),
			),
		);
		expect(results.map((r) => r.status)).toEqual([200, 200]);
		expect(results.map((r) => r.result.data?.alreadyPaid).sort()).toEqual([
			false,
			true,
		]);
		const winner = results.findIndex(
			(r) => r.result.data?.alreadyPaid === false,
		);
		const stored = await prisma.payment.findUniqueOrThrow({
			where: { id: payment.id },
		});
		expect(stored.status).toBe('PAID');
		expect(stored.paidAt?.toISOString().slice(0, 10)).toBe(
			paidDates[winner],
		);
		const refreshed = await request(
			ids.manager,
			'GET',
			path + '?schoolId=' + ids.school,
			{},
		);
		for (const response of results) {
			expect(response.result.data?.summary).toEqual(
				refreshed.result.data?.summary,
			);
			expect(response.result.data?.summary).toMatchObject({
				paidAmount: '10.00',
				unpaidAmount: '0.00',
			});
		}
		const undone = await request(
			ids.manager,
			'PATCH',
			path + '/' + payment.id + '/mark-unpaid',
			{ schoolId: ids.school },
		);
		expect(undone.status).toBe(200);
		expect(undone.result.data?.summary).toEqual(
			created.result.data?.summary,
		);
		// Default read uses the new school; the explicit history remains owned by the old school.
		expect((await request(ids.manager, 'GET', path, {})).status).toBe(403);
		const history = await request(
			ids.manager,
			'GET',
			path + '?schoolId=' + ids.school,
			{},
		);
		expect(history.status).toBe(200);
		expect(history.result.data?.payments).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ id: payment.id }),
			]),
		);
		for (const actor of [ids.admin, ids.instructorUser, ids.studentUser]) {
			expect(
				(
					await request(
						actor,
						'PATCH',
						path + '/' + payment.id + '/mark-paid',
						{},
					)
				).status,
			).toBe(403);
		}
	});
});
