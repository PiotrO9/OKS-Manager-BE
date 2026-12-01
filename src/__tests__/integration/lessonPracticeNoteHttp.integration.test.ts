import { type LessonStatus, type LessonType, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	it,
	vi,
} from 'vitest';

vi.mock('../../lib/supabase', () => ({
	getSupabaseClient: () => ({
		auth: {
			getClaims: async (token: string) => ({
				data: {
					claims: JSON.parse(
						Buffer.from(token.split('.')[1]!, 'base64url').toString(
							'utf8',
						),
					),
				},
				error: null,
			}),
		},
	}),
}));

import { createApp } from '../../app';
import { getPrisma } from '../../lib/prisma';

const db = getPrisma();
const roles = {
	author: Role.INSTRUCTOR,
	substitute: Role.INSTRUCTOR,
	outsider: Role.INSTRUCTOR,
	student: Role.STUDENT,
	classmate: Role.STUDENT,
	manager: Role.MANAGER,
};
type Actor = keyof typeof roles;
const actors = Object.keys(roles) as Actor[];
const accounts = Object.fromEntries(
	actors.map((name) => [
		name,
		{
			id: randomUUID(),
			sessionId: randomUUID(),
			profileId: randomUUID(),
		},
	]),
) as Record<Actor, { id: string; sessionId: string; profileId: string }>;
const schoolId = randomUUID();
const otherSchoolId = randomUUID();
const courseId = randomUUID();
const otherCourseId = randomUUID();
const vehicleId = randomUUID();
let server: Server;
let baseUrl: string;

function headers(actor?: Actor): Record<string, string> {
	if (!actor) return {};
	const payload = Buffer.from(
		JSON.stringify({
			sub: accounts[actor].id,
			session_id: accounts[actor].sessionId,
		}),
	).toString('base64url');
	return { authorization: `Bearer header.${payload}.signature` };
}

function request(
	actor: Actor | undefined,
	id: string,
	method: 'GET' | 'PUT' = 'GET',
	body?: unknown,
) {
	return fetch(`${baseUrl}/lessons/${id}/practice-note`, {
		method,
		headers: new Headers({
			...headers(actor),
			'content-type': 'application/json',
		}),
		body: body === undefined ? undefined : JSON.stringify(body),
	});
}

async function save(id: string, text: string) {
	const res = await request('author', id, 'PUT', { text });
	expect(res.status).toBe(200);
	return (await res.json()).data;
}

async function read(id: string, actor: Actor = 'author') {
	const res = await request(actor, id);
	expect(res.status).toBe(200);
	expect(res.headers.get('cache-control')).toContain('no-store');
	return (await res.json()).data;
}

function lesson(
	day: number,
	overrides: {
		courseId?: string;
		studentId?: string;
		instructorId?: string;
		status?: LessonStatus;
		deletedAt?: Date;
		lessonType?: LessonType;
	} = {},
) {
	const start = new Date();
	start.setUTCHours(10, 0, 0, 0);
	start.setUTCDate(start.getUTCDate() + day);
	return db.lesson.create({
		data: {
			vehicleId,
			startTime: start,
			endTime: new Date(start.getTime() + 60 * 60 * 1000),
			instructorId: accounts.author.profileId,
			studentId: accounts.student.profileId,
			courseId,
			lessonType: 'PRACTICE',
			status: 'COMPLETED',
			...overrides,
		},
	});
}

describe('private instructor practice notes over HTTP', () => {
	beforeAll(async () => {
		await db.$transaction(async (tx) => {
			await tx.user.createMany({
				data: actors.map((name) => ({
					id: accounts[name].id,
					firstName: 'Test',
					lastName: name,
					role: roles[name],
					email: `${accounts[name].id}@example.test`,
				})),
			});
			await tx.accountSession.createMany({
				data: actors.map((name) => ({
					userId: accounts[name].id,
					sessionId: accounts[name].sessionId,
				})),
			});
			await tx.drivingSchool.createMany({
				data: [schoolId, otherSchoolId].map((id) => ({
					id,
					name: 'Practice notes school',
					ownerId: accounts.manager.id,
				})),
			});
			await tx.vehicle.create({
				data: {
					id: vehicleId,
					schoolId,
					name: 'Test car',
					registrationNumber: vehicleId,
				},
			});
			for (const id of [courseId, otherCourseId]) {
				await tx.course.create({
					data: {
						id,
						name: 'Practice notes course',
						kind: 'PRACTICAL',
						category: 'B',
						totalHours: 30,
						courseType: { connect: { code: 'B' } },
						school: { connect: { id: schoolId } },
					},
				});
			}
			for (const name of ['author', 'substitute', 'outsider'] as const) {
				await tx.instructorProfile.create({
					data: {
						id: accounts[name].profileId,
						userId: accounts[name].id,
						licenseNumber: accounts[name].id,
						instructorSchools: {
							create: {
								schoolId:
									name === 'outsider'
										? otherSchoolId
										: schoolId,
							},
						},
					},
				});
			}
			await tx.studentProfile.createMany({
				data: (['student', 'classmate'] as const).map((name) => ({
					id: accounts[name].profileId,
					userId: accounts[name].id,
				})),
			});
		});
		server = createApp().listen(0, '127.0.0.1');
		await new Promise<void>((resolve, reject) => {
			server.once('listening', resolve);
			server.once('error', reject);
		});
		baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});

	afterEach(async () => {
		await db.lesson.deleteMany({
			where: { courseId: { in: [courseId, otherCourseId] } },
		});
	});

	afterAll(async () => {
		if (server)
			await new Promise<void>((resolve, reject) =>
				server.close((err) => (err ? reject(err) : resolve())),
			);
		await db.drivingSchool.deleteMany({
			where: { id: { in: [schoolId, otherSchoolId] } },
		});
		await db.user.deleteMany({
			where: { id: { in: actors.map((name) => accounts[name].id) } },
		});
		await db.$disconnect();
	});

	it('creates, reopens and clears an optional note on the assigned completed lesson', async () => {
		const past = await lesson(-3);
		expect(await read(past.id)).toMatchObject({ mode: 'edit', note: null });
		const saved = await save(past.id, '  Parkowanie równoległe  ');
		expect(saved).toMatchObject({
			mode: 'edit',
			courseName: 'Practice notes course',
			note: {
				text: 'Parkowanie równoległe',
				authorName: 'Test author',
				lessonStartTime: past.startTime.toISOString(),
				updatedAt: expect.any(String),
			},
		});
		expect(await read(past.id)).toEqual(saved);
		expect(await save(past.id, 'Parkowanie równoległe')).toEqual(saved);
		expect((await save(past.id, '  ')).note).toBeNull();
		expect((await save(past.id, '')).note).toBeNull();
		expect((await read(past.id)).note).toBeNull();
	});

	it('returns the last earlier nonempty note by lesson date to a substitute for this student and course', async () => {
		const first = await lesson(-7);
		const latest = await lesson(-5);
		await lesson(-4); // A later drive without a note.
		const elsewhere = await lesson(-3, { courseId: otherCourseId });
		const anotherStudent = await lesson(-2, {
			studentId: accounts.classmate.profileId,
		});
		const next = await lesson(1, {
			status: 'SCHEDULED',
			instructorId: accounts.substitute.profileId,
		});
		expect(await read(next.id, 'substitute')).toMatchObject({
			mode: 'read',
			note: null,
		});
		await save(latest.id, 'Manewry');
		await save(first.id, 'Updated last but older lesson');
		await save(elsewhere.id, 'Wrong course');
		await save(anotherStudent.id, 'Wrong student');
		expect(await read(next.id, 'substitute')).toMatchObject({
			mode: 'read',
			note: {
				text: 'Manewry',
				authorName: 'Test author',
				lessonStartTime: latest.startTime.toISOString(),
			},
		});
		await save(latest.id, '');
		expect((await read(next.id, 'substitute')).note.text).toBe(
			'Updated last but older lesson',
		);
	});

	it.each(['GET', 'PUT'] as const)(
		'%s denies anonymous, student, manager and unassigned instructors',
		async (method) => {
			const past = await lesson(-1);
			await save(past.id, 'Private note');
			const body = method === 'PUT' ? { text: 'Replacement' } : undefined;
			for (const [actor, status] of [
				[undefined, 401],
				['student', 403],
				['manager', 403],
				['substitute', 404],
				['outsider', 404],
			] as const) {
				const res = await request(actor, past.id, method, body);
				expect(res.status).toBe(status);
				expect(await res.text()).not.toContain('Private note');
			}
			expect((await read(past.id)).note.text).toBe('Private note');
		},
	);

	it('allows a reassigned instructor to read the original author without changing or erasing their note', async () => {
		const past = await lesson(-2);
		await save(past.id, 'Original advice');
		await db.lesson.update({
			where: { id: past.id },
			data: { instructorId: accounts.substitute.profileId },
		});
		expect((await request('author', past.id)).status).toBe(404);
		expect(await read(past.id, 'substitute')).toMatchObject({
			mode: 'read',
			note: { text: 'Original advice', authorName: 'Test author' },
		});
		for (const text of ['Replacement', '']) {
			expect(
				(await request('substitute', past.id, 'PUT', { text })).status,
			).toBe(403);
		}
		expect((await read(past.id, 'substitute')).note.text).toBe(
			'Original advice',
		);
	});

	it('rejects a still-assigned instructor after the school membership is removed', async () => {
		const past = await lesson(-2);
		await save(past.id, 'Private advice');
		const membership = {
			instructorId: accounts.author.profileId,
			schoolId,
		};
		await db.instructorSchool.deleteMany({ where: membership });
		try {
			expect((await request('author', past.id)).status).toBe(404);
			expect(
				(
					await request('author', past.id, 'PUT', {
						text: 'Replacement',
					})
				).status,
			).toBe(404);
		} finally {
			await db.instructorSchool.create({ data: membership });
		}
	});

	it('treats concurrent identical saves as one note', async () => {
		const past = await lesson(-1);
		const [first, second] = await Promise.all([
			save(past.id, 'Parkowanie'),
			save(past.id, 'Parkowanie'),
		]);
		expect(first.note.text).toBe('Parkowanie');
		expect(second.note.text).toBe('Parkowanie');
		expect((await read(past.id)).note.text).toBe('Parkowanie');
		expect(
			await db.lessonPracticeNote.count({ where: { lessonId: past.id } }),
		).toBe(1);
	});

	it('rejects invalid text and preserves the previous 500-character value', async () => {
		const past = await lesson(-1);
		const text = 'a'.repeat(500);
		await save(past.id, text);
		for (const body of [{ text: 'b'.repeat(501) }, { text: null }, {}]) {
			expect((await request('author', past.id, 'PUT', body)).status).toBe(
				400,
			);
		}
		expect((await read(past.id)).note.text).toBe(text);
	});

	it.each([
		{ status: 'CANCELLED' as const },
		{
			status: 'NO_SHOW' as const,
			noShowConfirmedAt: new Date(),
			noShowConfirmedByUserId: accounts.author.id,
		},
		{ lessonType: 'THEORY' as const },
		{ deletedAt: new Date() },
	])(
		'excludes ineligible lessons %o both as a source and as a target',
		async (change) => {
			const past = await lesson(-2);
			await save(past.id, 'Must no longer surface');
			await db.lesson.update({ where: { id: past.id }, data: change });
			expect((await request('author', past.id)).status).toBe(404);
			expect(
				(await request('author', past.id, 'PUT', { text: 'Edit' })).ok,
			).toBe(false);
			const next = await lesson(1, { status: 'SCHEDULED' });
			expect((await read(next.id)).note).toBeNull();
		},
	);

	it('keeps scheduled lessons read-only even when their end time has passed', async () => {
		for (const offset of [-1, 1]) {
			const slot = await lesson(offset, { status: 'SCHEDULED' });
			const res = await request('author', slot.id, 'PUT', {
				text: 'Invalid',
			});
			expect(res.status).toBeGreaterThanOrEqual(400);
			expect(res.status).toBeLessThan(500);
		}
	});

	it('excludes note content from the weekly schedule of both student and instructor', async () => {
		const past = await lesson(-1);
		await save(past.id, 'Private advice about parking');
		const day = past.startTime.toISOString().slice(0, 10);
		for (const actor of ['author', 'student'] as const) {
			const res = await fetch(
				`${baseUrl}/schedule/me?dateFrom=${day}&dateTo=${day}`,
				{ headers: new Headers(headers(actor)) },
			);
			expect(res.status).toBe(200);
			const json = await res.json();
			expect(
				json.data.items.map((row: { id: string }) => row.id),
			).toContain(past.id);
			expect(JSON.stringify(json)).not.toContain(
				'Private advice about parking',
			);
		}
	});
});
