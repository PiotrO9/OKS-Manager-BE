import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { getPrisma } from '../../lib/prisma';
import { updateDrivingSchoolForOwner } from '../../services/driving-school/commands';
import { listDrivingSchoolsForOwner } from '../../services/driving-school/queries';

const db = getPrisma();
const ownerId = randomUUID();
const outsiderId = randomUUID();
const firstId = randomUUID();
const secondId = randomUUID();
const studentId = randomUUID();
const instructorId = randomUUID();
const sessions = new Map<string, string>(
	[ownerId, studentId].map((id) => [id, randomUUID()]),
);
const auth = vi.hoisted(() => ({ userId: '' }));
vi.mock('../../lib/supabase', () => ({
	getSupabaseClient: () => ({
		auth: {
			getClaims: async () => ({
				data: { claims: { sub: auth.userId } },
				error: null,
			}),
		},
	}),
}));
let server: Server;
let baseUrl: string;

async function request(actor: string, url: string, body?: object) {
	auth.userId = actor;
	const token = Buffer.from(
		JSON.stringify({ session_id: sessions.get(actor) }),
	).toString('base64url');
	const response = await fetch(baseUrl + url, {
		method: body ? 'PATCH' : 'GET',
		headers: {
			authorization: 'Bearer header.' + token + '.signature',
			'content-type': 'application/json',
		},
		...(body && { body: JSON.stringify(body) }),
	});
	return { status: response.status, ...(await response.json()) };
}

describe('owner cancellation settings', () => {
	beforeAll(async () => {
		await db.user.createMany({
			data: [ownerId, outsiderId].map((id) => ({
				id,
				firstName: 'Test',
				lastName: 'Manager',
				email: id + '@test.example',
				role: 'MANAGER' as const,
			})),
		});
		await db.drivingSchool.createMany({
			data: [firstId, secondId].map((id) => ({
				id,
				name: 'OSK-' + id,
				ownerId,
			})),
		});
		await db.user.createMany({
			data: [
				{
					id: studentId,
					role: 'STUDENT' as const,
					firstName: 'Student',
					lastName: 'Test',
					email: studentId + '@test.example',
				},
				{
					id: instructorId,
					role: 'INSTRUCTOR' as const,
					firstName: 'Instructor',
					lastName: 'Test',
					email: instructorId + '@test.example',
				},
			],
		});
		await db.accountSession.createMany({
			data: Array.from(sessions, ([userId, sessionId]) => ({
				userId,
				sessionId,
			})),
		});
		server = createApp().listen(0, '127.0.0.1');
		await new Promise<void>((ok, fail) => {
			server.once('error', fail);
			server.once('listening', ok);
		});
		baseUrl = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
	});
	afterAll(async () => {
		if (server)
			await new Promise<void>((resolve) => server.close(() => resolve()));
		await db.lesson.deleteMany({
			where: { course: { schoolId: secondId } },
		});
		await db.user.updateMany({
			where: { id: ownerId },
			data: { defaultOskId: null },
		});
		await db.drivingSchool.deleteMany({ where: { ownerId } });
		await db.user.deleteMany({
			where: {
				id: { in: [ownerId, outsiderId, studentId, instructorId] },
			},
		});
	});

	it('reads the old default, updates one school, preserves an omitted limit and resets to zero', async () => {
		const readLimits = async () => {
			const { schools } = await listDrivingSchoolsForOwner(ownerId);
			return Object.fromEntries(
				schools.map((school) => [
					school.id,
					school.studentCancellationNoticeHours,
				]),
			);
		};
		expect(await readLimits()).toEqual({ [firstId]: 0, [secondId]: 0 });
		await updateDrivingSchoolForOwner(ownerId, firstId, {
			studentCancellationNoticeHours: 24,
		});
		await updateDrivingSchoolForOwner(ownerId, firstId, {
			city: 'Warszawa',
		});
		expect(await readLimits()).toEqual({ [firstId]: 24, [secondId]: 0 });
		await expect(
			updateDrivingSchoolForOwner(outsiderId, firstId, {
				studentCancellationNoticeHours: 48,
			}),
		).rejects.toMatchObject({ statusCode: 403 });
		expect(await readLimits()).toEqual({ [firstId]: 24, [secondId]: 0 });
		await updateDrivingSchoolForOwner(ownerId, firstId, {
			studentCancellationNoticeHours: 0,
		});
		expect(await readLimits()).toEqual({ [firstId]: 0, [secondId]: 0 });
	});
	it('shows a new school policy on booked lessons, records both actors and restricts manager history over HTTP', async () => {
		const student = await db.studentProfile.create({
			data: { userId: studentId },
		});
		const instructor = await db.instructorProfile.create({
			data: { userId: instructorId, licenseNumber: instructorId },
		});
		const course = await db.course.create({
			data: {
				schoolId: secondId,
				name: 'Practice',
				kind: 'PRACTICAL',
				totalHours: 30,
				category: 'B',
				courseTypeId: (
					await db.courseType.findUniqueOrThrow({
						where: { code: 'B' },
					})
				).id,
			},
		});
		const vehicle = await db.vehicle.create({
			data: {
				schoolId: secondId,
				name: 'Car',
				registrationNumber: randomUUID(),
			},
		});
		const lessons = await Promise.all(
			[48, 3].map((hours) => {
				const start = Date.now() + hours * 3600000;
				return db.lesson.create({
					data: {
						studentId: student.id,
						instructorId: instructor.id,
						courseId: course.id,
						vehicleId: vehicle.id,
						lessonType: 'PRACTICE',
						startTime: new Date(start),
						endTime: new Date(start + 3600000),
					},
				});
			}),
		);
		const [early, late] = lessons as [
			(typeof lessons)[number],
			(typeof lessons)[number],
		];
		const query = new URLSearchParams({
			dateFrom: new Date(Date.now() - 86400000)
				.toISOString()
				.slice(0, 10),
			dateTo: new Date(Date.now() + 4 * 86400000)
				.toISOString()
				.slice(0, 10),
		});
		const cancel = (lesson: typeof early) =>
			request(studentId, '/lessons/' + lesson.id + '/cancel', {
				expectedStartTime: lesson.startTime.toISOString(),
				expectedEndTime: lesson.endTime.toISOString(),
			});
		expect(
			await request(ownerId, '/driving-schools/' + secondId, {
				studentCancellationNoticeHours: 24,
			}),
		).toMatchObject({
			status: 200,
			data: { studentCancellationNoticeHours: 24 },
		});
		const mine = await request(studentId, '/schedule/me?' + query);
		expect(mine.data.items).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: early.id,
					studentCancellation: {
						allowed: true,
						noticeHours: 24,
						deadline: new Date(
							early.startTime.getTime() - 86400000,
						).toISOString(),
					},
				}),
				expect.objectContaining({
					id: late.id,
					studentCancellation: expect.objectContaining({
						allowed: false,
					}),
				}),
			]),
		);
		const stale = {
			...early,
			startTime: new Date(early.startTime.getTime() - 7 * 86400000),
			endTime: new Date(early.endTime.getTime() - 7 * 86400000),
		};
		expect(await cancel(stale)).toMatchObject({
			status: 409,
			code: 'LESSON_CHANGED',
			details: {
				currentStartTime: early.startTime.toISOString(),
				currentEndTime: early.endTime.toISOString(),
			},
		});
		expect(await cancel(early)).toMatchObject({ status: 200 });
		expect(await cancel(early)).toMatchObject({
			status: 409,
			code: 'LESSON_ALREADY_CANCELLED',
		});
		expect(await cancel(late)).toMatchObject({
			status: 409,
			code: 'CANCELLATION_DEADLINE_PASSED',
		});
		expect(
			await request(ownerId, '/lessons/' + late.id, {
				status: 'CANCELLED',
			}),
		).toMatchObject({ status: 200 });
		expect(
			(await request(studentId, '/schedule/me?' + query)).data.items,
		).toEqual([]);
		query.set('schoolId', secondId);
		query.set('studentId', student.id);
		query.set('includeCancelled', 'true');
		const history = '/schedule?' + query;
		expect(await request(studentId, history)).toMatchObject({
			status: 403,
		});
		expect((await request(ownerId, history)).data.items).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: early.id,
					cancellation: {
						by: { firstName: 'Student', lastName: 'Test' },
						at: expect.any(String),
					},
				}),
				expect.objectContaining({
					id: late.id,
					cancellation: {
						by: { firstName: 'Test', lastName: 'Manager' },
						at: expect.any(String),
					},
				}),
			]),
		);
	});
});
