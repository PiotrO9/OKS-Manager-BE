import { type LessonStatus, type Prisma, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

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
function account(role: Role) {
	return { id: randomUUID(), sessionId: randomUUID(), role };
}
const manager = account(Role.MANAGER);
const otherManager = account(Role.MANAGER);
const instructor = account(Role.INSTRUCTOR);
const student = account(Role.STUDENT);
const otherInstructor = account(Role.INSTRUCTOR);
const accounts = [manager, otherManager, instructor, student, otherInstructor];
const schoolId = randomUUID();
const otherSchoolId = randomUUID();
const courseId = randomUUID();
const otherCourseId = randomUUID();
const instructorId = randomUUID();
const otherInstructorId = randomUUID();
const studentId = randomUUID();
const vehicleId = randomUUID();
const otherVehicleId = randomUUID();
const ids = {
	completed45: randomUUID(),
	completed90: randomUUID(),
	absent: randomUUID(),
	cancelled: randomUUID(),
	planned: randomUUID(),
};
const month = '2026-11';
let server: Server;
let origin: string;

function lesson(
	start: string,
	minutes: number,
	status: LessonStatus,
	override: Partial<Prisma.LessonCreateManyInput> = {},
): Prisma.LessonCreateManyInput {
	const startTime = new Date(start);
	const endTime = new Date(startTime.getTime() + minutes * 60_000);
	return {
		lessonType: 'PRACTICE',
		status,
		instructorId,
		studentId,
		vehicleId,
		courseId,
		startTime,
		endTime,
		noShowConfirmedAt: status === 'NO_SHOW' ? endTime : null,
		...override,
	};
}

function report(
	actor: ReturnType<typeof account> | null,
	profile: string = instructorId,
	filters: Record<string, string> = {},
) {
	const token = actor
		? Buffer.from(
				JSON.stringify({ sub: actor.id, session_id: actor.sessionId }),
			).toString('base64url')
		: '';
	const query = new URLSearchParams({ month, schoolId, ...filters });
	return fetch(`${origin}/instructors/${profile}/monthly-report?${query}`, {
		headers: actor
			? { Authorization: `Bearer header.${token}.signature` }
			: {},
	});
}

async function data(
	actor: ReturnType<typeof account>,
	profile: string = instructorId,
	filters: Record<string, string> = {},
) {
	const response = await report(actor, profile, filters);
	expect(response.status).toBe(200);
	return (await response.json()).data;
}

beforeAll(async () => {
	await db.$transaction(async (tx) => {
		await tx.user.createMany({
			data: accounts.map(({ id, role }) => ({
				id,
				role,
				email: `${id}@example.test`,
				firstName: 'Anna',
				lastName: 'Śliwa',
			})),
		});
		await tx.accountSession.createMany({
			data: accounts.map(({ id, sessionId }) => ({
				userId: id,
				sessionId,
			})),
		});
		await tx.drivingSchool.createMany({
			data: [
				{ id: schoolId, ownerId: manager.id, name: 'OSK Wrocław' },
				{
					id: otherSchoolId,
					ownerId: otherManager.id,
					name: 'Druga szkoła',
				},
			],
		});
		for (const [id, school] of [
			[courseId, schoolId],
			[otherCourseId, otherSchoolId],
		] as const) {
			await tx.course.create({
				data: {
					id,
					category: 'B',
					name: 'Kurs B',
					totalHours: 30,
					kind: 'PRACTICAL',
					school: { connect: { id: school } },
					courseType: { connect: { code: 'B' } },
				},
			});
		}
		for (const [id, user] of [
			[instructorId, instructor.id],
			[otherInstructorId, otherInstructor.id],
		] as const) {
			await tx.instructorProfile.create({
				data: {
					id,
					userId: user,
					licenseNumber: id,
					instructorSchools: { create: { schoolId } },
				},
			});
		}
		await tx.studentProfile.create({
			data: { id: studentId, userId: student.id },
		});
		await tx.vehicle.createMany({
			data: [
				{
					id: vehicleId,
					schoolId,
					name: 'Car',
					registrationNumber: vehicleId,
				},
				{
					id: otherVehicleId,
					schoolId: otherSchoolId,
					name: 'Car',
					registrationNumber: otherVehicleId,
				},
			],
		});
		await tx.lesson.createMany({
			data: [
				lesson('2026-11-03T07:00:00Z', 45, 'COMPLETED', {
					id: ids.completed45,
				}),
				lesson('2026-11-10T09:00:00Z', 90, 'COMPLETED', {
					id: ids.completed90,
				}),
				lesson('2026-11-17T08:00:00Z', 60, 'NO_SHOW', {
					id: ids.absent,
				}),
				lesson('2026-11-24T12:00:00Z', 60, 'CANCELLED', {
					id: ids.cancelled,
					cancelledAt: new Date('2026-10-25T18:30:00Z'),
				}),
				lesson('2026-11-25T07:00:00Z', 45, 'SCHEDULED', {
					id: ids.planned,
				}),
				lesson('2026-11-05T07:00:00Z', 60, 'COMPLETED', {
					deletedAt: new Date(),
				}),
				lesson('2026-11-06T07:00:00Z', 60, 'COMPLETED', {
					lessonType: 'THEORY',
				}),
				lesson('2026-11-07T07:00:00Z', 60, 'COMPLETED', {
					courseId: otherCourseId,
					vehicleId: otherVehicleId,
				}),
				lesson('2026-11-08T07:00:00Z', 60, 'COMPLETED', {
					instructorId: otherInstructorId,
				}),
			],
		});
	});
	server = createApp().listen(0, '127.0.0.1');
	await new Promise<void>((resolve, reject) => {
		server.once('listening', resolve);
		server.once('error', reject);
	});
	origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
	if (server)
		await new Promise<void>((resolve, reject) =>
			server.close((err) => (err ? reject(err) : resolve())),
		);
	await db.lesson.deleteMany({
		where: { courseId: { in: [courseId, otherCourseId] } },
	});
	await db.drivingSchool.deleteMany({
		where: { id: { in: [schoolId, otherSchoolId] } },
	});
	await db.user.deleteMany({
		where: { id: { in: accounts.map((a) => a.id) } },
	});
	await db.$disconnect();
});

describe('monthly instructor settlement over HTTP', () => {
	it('uses the same school-scoped practice lessons and credited time for the manager and instructor', async () => {
		const managed = await data(manager);
		expect(await data(instructor, 'me')).toEqual(managed);
		expect(managed).toMatchObject({
			month,
			schoolId,
			schoolName: 'OSK Wrocław',
			instructorId,
			instructorName: 'Anna Śliwa',
			summary: {
				completedMinutes: 135,
				noShowMinutes: 60,
				cancelledMinutes: 60,
				creditedMinutes: 195,
			},
			reportVersion: expect.stringMatching(/^[0-9a-f]{64}$/),
		});
		expect(managed.rows).toHaveLength(5);
		expect(
			managed.rows.map((row: { lessonId: string }) => row.lessonId),
		).toEqual(Object.values(ids));
		expect(
			managed.rows.map(
				(row: { creditedMinutes: number }) => row.creditedMinutes,
			),
		).toEqual([45, 90, 60, 0, 0]);
		expect(managed.rows[0]).toEqual({
			lessonId: ids.completed45,
			startTime: '2026-11-03T07:00:00.000Z',
			endTime: '2026-11-03T07:45:00.000Z',
			status: 'COMPLETED',
			durationMinutes: 45,
			creditedMinutes: 45,
		});
	});

	it('exports a Polish CSV with BOM, Warsaw times, all visible statuses and matching minute totals', async () => {
		const response = await report(instructor, 'me', {
			format: 'csv',
			reportVersion: (await data(instructor, 'me')).reportVersion,
		});
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toContain('text/csv');
		expect(response.headers.get('content-disposition')).toContain(
			'attachment',
		);
		const buffer = Buffer.from(await response.arrayBuffer());
		expect(buffer.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
		const lines = buffer
			.subarray(3)
			.toString('utf8')
			.trimEnd()
			.split('\r\n');
		expect(lines).toEqual([
			'Data;Początek;Koniec;Status;Czas (min);Zaliczono (min)',
			'03.11.2026;08:00;08:45;Zrealizowana;45;45',
			'10.11.2026;10:00;11:30;Zrealizowana;90;90',
			'17.11.2026;09:00;10:00;Nieobecność;60;60',
			'24.11.2026;13:00;14:00;Odwołana;60;0',
			'25.11.2026;08:00;08:45;Zaplanowana;45;0',
			'',
			'Podsumowanie;Minuty',
			'Zrealizowane;135',
			'Nieobecności;60',
			'Odwołane;60',
			'Zaliczono;195',
		]);
	});

	it('applies the identical status filter to JSON, totals and CSV', async () => {
		const filters = { status: 'CANCELLED' };
		const result = await data(manager, instructorId, filters);
		expect(result.rows).toHaveLength(1);
		expect(result.rows[0]).toMatchObject({
			lessonId: ids.cancelled,
			durationMinutes: 60,
			creditedMinutes: 0,
		});
		expect(result.summary).toEqual({
			completedMinutes: 0,
			noShowMinutes: 0,
			cancelledMinutes: 60,
			creditedMinutes: 0,
		});
		const response = await report(manager, instructorId, {
			...filters,
			format: 'csv',
			reportVersion: result.reportVersion,
		});
		expect(response.status).toBe(200);
		const csv = await response.text();
		expect(csv).toContain('24.11.2026;13:00;14:00;Odwołana;60;0');
		expect(csv).not.toContain('03.11.2026');
		expect(csv).toContain('Zaliczono;0');
	});

	it('reports Warsaw month boundaries across DST and actual elapsed minutes at the clock change', async () => {
		const cases = [
			lesson('2026-02-28T22:59:00Z', 45, 'COMPLETED'),
			lesson('2026-02-28T23:00:00Z', 45, 'COMPLETED'),
			lesson('2026-03-29T00:30:00Z', 60, 'COMPLETED'),
			lesson('2026-03-31T21:59:00Z', 45, 'COMPLETED'),
			lesson('2026-03-31T22:00:00Z', 45, 'COMPLETED'),
		];
		await db.lesson.createMany({ data: cases });
		const result = await data(manager, instructorId, { month: '2026-03' });
		expect(
			result.rows.map((row: { startTime: string }) => row.startTime),
		).toEqual(
			cases
				.slice(1, 4)
				.map((row) => new Date(row.startTime).toISOString()),
		);
		expect(result.summary.creditedMinutes).toBe(150);
		const csv = await report(manager, instructorId, {
			month: '2026-03',
			format: 'csv',
			reportVersion: result.reportVersion,
		});
		expect(csv.status).toBe(200);
		expect(await csv.text()).toContain(
			'29.03.2026;01:30;03:30;Zrealizowana;60;60',
		);
	});

	it('returns an empty report and detects newly added rows on a later export', async () => {
		const filters = { month: '2027-01' };
		const initial = await data(manager, instructorId, filters);
		expect(initial.rows).toEqual([]);
		expect(initial.summary).toEqual({
			completedMinutes: 0,
			noShowMinutes: 0,
			cancelledMinutes: 0,
			creditedMinutes: 0,
		});
		const exportFilters = {
			...filters,
			format: 'csv',
			reportVersion: initial.reportVersion,
		};
		expect(
			(await report(manager, instructorId, exportFilters)).status,
		).toBe(200);
		await db.lesson.create({
			data: lesson('2026-12-31T23:01:00Z', 60, 'SCHEDULED'),
		});
		expect(
			(await report(manager, instructorId, exportFilters)).status,
		).toBe(409);
		const current = await data(manager, instructorId, filters);
		expect(current.rows).toHaveLength(1);
		expect(
			(
				await report(manager, instructorId, {
					...exportFilters,
					reportVersion: current.reportVersion,
				})
			).status,
		).toBe(200);
	});

	it('checks the current school assignment again when downloading a viewed report', async () => {
		const viewed = await data(otherInstructor, 'me');
		await db.instructorSchool.updateMany({
			where: { instructorId: otherInstructorId },
			data: { schoolId: otherSchoolId },
		});
		try {
			for (const [actor, target] of [
				[otherInstructor, 'me'],
				[manager, otherInstructorId],
			] as const) {
				const response = await report(actor, target, {
					format: 'csv',
					reportVersion: viewed.reportVersion,
				});
				expect(response.status).toBe(404);
				expect(response.headers.get('content-type')).not.toContain(
					'text/csv',
				);
			}
		} finally {
			await db.instructorSchool.updateMany({
				where: {
					instructorId: otherInstructorId,
				},
				data: { schoolId },
			});
		}
	});

	it.each([
		['student', student, instructorId, schoolId],
		['manager of a different school', otherManager, instructorId, schoolId],
		['unassigned school', instructor, 'me', otherSchoolId],
		[
			'office route used by an instructor',
			instructor,
			otherInstructorId,
			schoolId,
		],
	] as const)(
		'rejects JSON and CSV for %s',
		async (_, actor, target, school) => {
			const version = (await data(manager)).reportVersion;
			for (const extra of [
				{},
				{ format: 'csv', reportVersion: version },
			] as Record<string, string>[]) {
				expect([403, 404]).toContain(
					(
						await report(actor, target, {
							...extra,
							schoolId: school,
						})
					).status,
				);
			}
		},
	);

	it('requires authentication and validates month and status', async () => {
		expect((await report(null)).status).toBe(401);
		expect(
			(await report(manager, instructorId, { month: '2026-13' })).status,
		).toBe(400);
		expect(
			(await report(manager, instructorId, { status: 'MISSING' })).status,
		).toBe(400);
	});
});
