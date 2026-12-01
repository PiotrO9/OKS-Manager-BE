import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Lesson, LessonStatus, Role } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { getPrisma } from '../../lib/prisma';
import { confirmLessonNoShow } from '../../services/lesson/confirmNoShow';

vi.mock('../../lib/supabase', () => ({
	getSupabaseClient: () => ({
		auth: {
			getClaims: async (token: string) => ({
				data: {
					claims: JSON.parse(
						Buffer.from(
							token.split('.')[1]!,
							'base64url',
						).toString(),
					),
				},
			}),
		},
	}),
}));

const db = getPrisma();
const owner = randomUUID();
const outsider = randomUUID();
const student = randomUUID();
const instructor = randomUUID();
const schoolId = randomUUID();
const courseId = randomUUID();
const studentId = randomUUID();
const instructorId = randomUUID();
const vehicleId = randomUUID();
let nextStart = Date.parse('2024-06-03T06:00Z');
const sessions = new Map<string, string>(
	[owner, outsider, student, instructor].map((id) => [id, randomUUID()]),
);
let server: Server;

function makeLesson(
	overrides: Partial<
		Pick<
			Lesson,
			'status' | 'lessonType' | 'startTime' | 'endTime' | 'deletedAt'
		>
	> = {},
) {
	nextStart += 86400000;
	return db.lesson.create({
		data: {
			studentId,
			instructorId,
			courseId,
			vehicleId,
			lessonType: 'PRACTICE',
			startTime: new Date(nextStart),
			endTime: new Date(nextStart + 90 * 60000),
			...overrides,
		},
	});
}
function times(lesson: Lesson) {
	return {
		expectedStartTime: lesson.startTime.toISOString(),
		expectedEndTime: lesson.endTime.toISOString(),
	};
}
async function patch(
	userId: string,
	lesson: Lesson,
	body: object = times(lesson),
) {
	const jwt = Buffer.from(
		JSON.stringify({ sub: userId, session_id: sessions.get(userId) }),
	).toString('base64url');
	const { port } = server.address() as AddressInfo;
	const response = await fetch(
		`http://127.0.0.1:${port}/lessons/${lesson.id}/no-show`,
		{
			method: 'PATCH',
			headers: {
				authorization: 'Bearer header.' + jwt + '.signature',
				'content-type': 'application/json',
			},
			body: JSON.stringify(body),
		},
	);
	return { status: response.status, body: await response.json() };
}

describe('manager no-show confirmation with PostgreSQL', () => {
	beforeAll(async () => {
		for (const [id, role] of [
			[owner, Role.MANAGER],
			[outsider, Role.MANAGER],
			[student, Role.STUDENT],
			[instructor, Role.INSTRUCTOR],
		] as const) {
			await db.user.create({
				data: {
					id,
					role,
					firstName: 'No-show',
					lastName: 'Test',
					email: id + '@example.test',
				},
			});
		}
		await db.accountSession.createMany({
			data: Array.from(sessions, ([userId, sessionId]) => ({
				userId,
				sessionId,
			})),
		});
		await db.drivingSchool.create({
			data: { id: schoolId, ownerId: owner, name: 'OSK-15 test' },
		});
		await db.vehicle.create({
			data: {
				id: vehicleId,
				schoolId,
				name: 'Test car',
				registrationNumber: vehicleId,
			},
		});
		await db.studentProfile.create({
			data: { id: studentId, userId: student },
		});
		await db.instructorProfile.create({
			data: {
				id: instructorId,
				userId: instructor,
				licenseNumber: instructor,
			},
		});
		const category = await db.courseType.findUniqueOrThrow({
			where: { code: 'B' },
		});
		await db.course.create({
			data: {
				id: courseId,
				schoolId,
				name: 'OSK-15',
				kind: 'PRACTICAL',
				category: 'B',
				totalHours: 5,
				courseTypeId: category.id,
			},
		});
		server = createApp().listen(0, '127.0.0.1');
		await new Promise<void>((resolve, reject) => {
			server.once('listening', resolve);
			server.once('error', reject);
		});
	});
	afterAll(async () => {
		if (server)
			await new Promise<void>((resolve) => server.close(() => resolve()));
		await db.lesson.deleteMany({ where: { courseId } });
		await db.drivingSchool.deleteMany({ where: { id: schoolId } });
		await db.user.deleteMany({
			where: { id: { in: [...sessions.keys()] } },
		});
	});

	it('records exactly one timestamp and actor under concurrent retries', async () => {
		const lesson = await makeLesson();
		const [first, second] = await Promise.all([
			patch(owner, lesson),
			patch(owner, lesson),
		]);
		expect(first.status).toBe(200);
		expect(second).toEqual(first);
		const stored = await db.lesson.findUniqueOrThrow({
			where: { id: lesson.id },
		});
		expect(stored.noShowConfirmedByUserId).toBe(owner);
		expect(first.body.data).toEqual({
			id: lesson.id,
			status: 'NO_SHOW',
			noShowConfirmedAt: stored.noShowConfirmedAt!.toISOString(),
		});
		expect(await patch(owner, lesson)).toEqual(first);
	});
	it('enforces the exact end boundary on the server clock', async () => {
		const lesson = await makeLesson();
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			vi.setSystemTime(lesson.endTime.getTime() - 1);
			await expect(
				confirmLessonNoShow(
					{ id: owner, role: Role.MANAGER },
					lesson.id,
					times(lesson),
				),
			).rejects.toMatchObject({ statusCode: 409 });
			vi.setSystemTime(lesson.endTime);
			await expect(
				confirmLessonNoShow(
					{ id: owner, role: Role.MANAGER },
					lesson.id,
					times(lesson),
				),
			).resolves.toMatchObject({
				status: 'NO_SHOW',
				noShowConfirmedAt: lesson.endTime,
			});
		} finally {
			vi.useRealTimers();
		}
	});
	it.each([LessonStatus.CANCELLED, LessonStatus.COMPLETED])(
		'protects a %s lesson',
		async (status) => {
			const lesson = await makeLesson({ status });
			expect(await patch(owner, lesson)).toMatchObject({
				status: 409,
				body: { code: 'LESSON_NO_SHOW_CONFLICT' },
			});
			expect(
				await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } }),
			).toMatchObject({ status, noShowConfirmedAt: null });
		},
	);
	it('rejects a stale window even when both windows have ended', async () => {
		const lesson = await makeLesson();
		await db.lesson.update({
			where: { id: lesson.id },
			data: { endTime: new Date(lesson.endTime.getTime() + 60000) },
		});
		expect(await patch(owner, lesson)).toMatchObject({ status: 409 });
	});
	it.each(['cancel', 'reschedule'] as const)(
		'does not overwrite a concurrent %s operation',
		async (change) => {
			const lesson = await makeLesson();
			let confirmation: ReturnType<typeof patch> | undefined;
			await db.$transaction(async (tx) => {
				await tx.lesson.update({
					where: { id: lesson.id },
					data:
						change === 'cancel'
							? { status: 'CANCELLED' }
							: {
									endTime: new Date(
										lesson.endTime.getTime() + 60000,
									),
								},
				});
				confirmation = patch(owner, lesson);
			});
			expect(await confirmation).toMatchObject({
				status: 409,
				body: { code: 'LESSON_NO_SHOW_CONFLICT' },
			});
			expect(
				await db.lesson.findUniqueOrThrow({ where: { id: lesson.id } }),
			).toMatchObject({
				status: change === 'cancel' ? 'CANCELLED' : 'SCHEDULED',
				noShowConfirmedAt: null,
			});
		},
	);
	it('scopes access and disallows theory, deleted lessons and forged confirmation data', async () => {
		const lesson = await makeLesson();
		expect((await patch(outsider, lesson)).status).toBe(404);
		expect((await patch(student, lesson)).status).toBe(403);
		expect((await patch(instructor, lesson)).status).toBe(403);
		expect(
			(
				await patch(owner, lesson, {
					...times(lesson),
					noShowConfirmedByUserId: student,
				})
			).status,
		).toBe(400);
		expect(
			(await patch(owner, await makeLesson({ lessonType: 'THEORY' })))
				.status,
		).toBe(409);
		expect(
			(await patch(owner, await makeLesson({ deletedAt: new Date() })))
				.status,
		).toBe(404);
	});
});
