import { LessonStatus, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest';

const auth = vi.hoisted(() => ({ currentUser: '' }));
vi.mock('../../lib/supabase', () => ({
	getSupabaseClient: () => ({
		auth: {
			getClaims: async () => ({
				data: { claims: { sub: auth.currentUser } },
				error: null,
			}),
		},
	}),
}));

import { createApp } from '../../app';
import { getPrisma } from '../../lib/prisma';

const prisma = getPrisma();
const users = {
	manager: randomUUID(),
	assigned: randomUUID(),
	colleague: randomUUID(),
	outsider: randomUUID(),
	student: randomUUID(),
	secondStudent: randomUUID(),
};
const schoolId = randomUUID();
const otherSchoolId = randomUUID();
const lessonId = randomUUID();
const secondLessonId = randomUUID();
const assignedProfileId = randomUUID();
const sessions = new Map<string, string>(
	Object.values(users).map((id) => [id, randomUUID()]),
);
let server: Server;
let baseUrl: string;

function getContact(actor?: string, id: string = lessonId) {
	auth.currentUser = actor ?? '';
	const token = Buffer.from(
		JSON.stringify({ session_id: sessions.get(actor ?? '') }),
	).toString('base64url');
	return fetch(`${baseUrl}/lessons/${id}/student-contact`, {
		headers: actor
			? { authorization: `Bearer header.${token}.signature` }
			: {},
	});
}

describe('instructor lesson contact over HTTP', () => {
	beforeAll(async () => {
		await prisma.$transaction(async (db) => {
			const accounts = [
				{ id: users.manager, role: Role.MANAGER },
				{ id: users.assigned, role: Role.INSTRUCTOR },
				{ id: users.colleague, role: Role.INSTRUCTOR },
				{ id: users.outsider, role: Role.INSTRUCTOR },
				{
					id: users.student,
					role: Role.STUDENT,
					phone: '+48123456789',
				},
				{
					id: users.secondStudent,
					role: Role.STUDENT,
					phone: '+48234567890',
				},
			];
			await db.user.createMany({
				data: accounts.map((account) => ({
					...account,
					firstName: 'Contact',
					lastName: 'Test',
					email: `${account.id}@example.test`,
				})),
			});
			await db.accountSession.createMany({
				data: Array.from(sessions, ([userId, sessionId]) => ({
					userId,
					sessionId,
				})),
			});
			await db.drivingSchool.createMany({
				data: [schoolId, otherSchoolId].map((id) => ({
					id,
					ownerId: users.manager,
					name: 'Contact school',
				})),
			});
			const course = await db.course.create({
				data: {
					school: { connect: { id: schoolId } },
					name: 'Practice',
					kind: 'PRACTICAL',
					totalHours: 30,
					category: 'B',
					courseType: { connect: { code: 'B' } },
				},
			});
			const vehicle = await db.vehicle.create({
				data: {
					schoolId,
					name: 'Contact car',
					registrationNumber: randomUUID(),
				},
			});
			for (const userId of [
				users.assigned,
				users.colleague,
				users.outsider,
			]) {
				await db.instructorProfile.create({
					data: {
						id:
							userId === users.assigned
								? assignedProfileId
								: randomUUID(),
						userId,
						licenseNumber: userId,
						instructorSchools: {
							create: {
								schoolId:
									userId === users.outsider
										? otherSchoolId
										: schoolId,
							},
						},
					},
				});
			}
			for (const [userId, id, hour] of [
				[users.student, lessonId, 9],
				[users.secondStudent, secondLessonId, 11],
			] as const) {
				const student = await db.studentProfile.create({
					data: { userId },
				});
				await db.lesson.create({
					data: {
						id,
						courseId: course.id,
						instructorId: assignedProfileId,
						studentId: student.id,
						vehicleId: vehicle.id,
						lessonType: 'PRACTICE',
						startTime: new Date(Date.UTC(2026, 6, 1, hour)),
						endTime: new Date(Date.UTC(2026, 6, 1, hour + 1)),
					},
				});
			}
		});
		server = createApp().listen(0, '127.0.0.1');
		await new Promise<void>((resolve, reject) => {
			server.once('listening', resolve);
			server.once('error', reject);
		});
		baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});

	beforeEach(async () => {
		await prisma.$transaction([
			prisma.lesson.update({
				where: { id: lessonId },
				data: {
					lessonType: 'PRACTICE',
					status: 'SCHEDULED',
					deletedAt: null,
				},
			}),
			prisma.user.update({
				where: { id: users.student },
				data: { phone: '+48123456789' },
			}),
			prisma.instructorSchool.upsert({
				where: {
					uq_instructor_schools_instructor_id_school_id: {
						instructorId: assignedProfileId,
						schoolId,
					},
				},
				create: { instructorId: assignedProfileId, schoolId },
				update: { schoolId },
			}),
		]);
	});
	afterAll(async () => {
		if (server)
			await new Promise<void>((resolve, reject) =>
				server.close((error) => (error ? reject(error) : resolve())),
			);
		await prisma.lesson.deleteMany({
			where: { id: { in: [lessonId, secondLessonId] } },
		});
		await prisma.drivingSchool.deleteMany({
			where: { id: { in: [schoolId, otherSchoolId] } },
		});
		await prisma.user.deleteMany({
			where: { id: { in: Object.values(users) } },
		});
		await prisma.$disconnect();
	});
	it('returns only the specific student phone to the assigned instructor', async () => {
		for (const [id, phone] of [
			[lessonId, '+48123456789'],
			[secondLessonId, '+48234567890'],
		]) {
			const res = await getContact(users.assigned, id);
			expect(res.status).toBe(200);
			expect(res.headers.get('cache-control')).toContain('no-store');
			expect(await res.json()).toEqual({
				success: true,
				data: { phone },
			});
		}
	});
	it('represents an absent phone number as null', async () => {
		await prisma.user.update({
			where: { id: users.student },
			data: { phone: '   ' },
		});
		const res = await getContact(users.assigned);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			success: true,
			data: { phone: null },
		});
	});
	it('requires a session, instructor role and a valid UUID', async () => {
		expect((await getContact()).status).toBe(401);
		expect((await getContact(users.student)).status).toBe(403);
		expect((await getContact(users.manager)).status).toBe(403);
		expect((await getContact(users.assigned, 'invalid')).status).toBe(400);
	});
	it('hides a lesson from other instructors including a colleague at the same school', async () => {
		const missing = await getContact(users.assigned, randomUUID());
		expect(missing.status).toBe(404);
		const error = await missing.json();
		for (const id of [users.colleague, users.outsider]) {
			const res = await getContact(id);
			expect(res.status).toBe(404);
			expect(await res.json()).toEqual(error);
		}
	});
	it('excludes theory, cancelled, completed and deleted lessons', async () => {
		for (const change of [
			{ lessonType: 'THEORY' as const },
			{ status: LessonStatus.CANCELLED },
			{ status: LessonStatus.COMPLETED },
			{ deletedAt: new Date() },
		]) {
			await prisma.lesson.update({
				where: { id: lessonId },
				data: {
					lessonType: 'PRACTICE',
					status: 'SCHEDULED',
					deletedAt: null,
					...change,
				},
			});
			expect((await getContact(users.assigned)).status).toBe(404);
		}
	});
	it('revokes access when the assigned instructor leaves the school', async () => {
		await prisma.instructorSchool.deleteMany({
			where: { instructor: { userId: users.assigned } },
		});
		expect((await getContact(users.assigned, secondLessonId)).status).toBe(
			404,
		);
	});
});
