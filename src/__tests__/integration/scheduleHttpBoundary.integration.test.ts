import { Role } from '@prisma/client';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const authFixture = vi.hoisted(() => ({
	managerUserId: 'ed53af7e-e3f6-4da6-b6db-42935e32993f',
	studentUserId: '39866ac1-97fd-4fdf-b705-fe31037143d4',
	managerSessionId: globalThis.crypto.randomUUID(),
	studentSessionId: globalThis.crypto.randomUUID(),
	currentUserId: 'ed53af7e-e3f6-4da6-b6db-42935e32993f',
}));

function tokenForSession(sessionId: string): string {
	return `header.${Buffer.from(JSON.stringify({ session_id: sessionId })).toString('base64url')}.signature`;
}

vi.mock('../../lib/supabase', () => ({
	getSupabaseClient: () => ({
		auth: {
			getClaims: async () => ({
				data: { claims: { sub: authFixture.currentUserId } },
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

describe('schedule HTTP boundary', () => {
	beforeAll(async () => {
		await prisma.user.createMany({
			data: [
				{
					id: authFixture.managerUserId,
					firstName: 'HTTP',
					lastName: 'Manager',
					email: `schedule-http-${authFixture.managerUserId}@example.test`,
					role: Role.MANAGER,
				},
				{
					id: authFixture.studentUserId,
					firstName: 'HTTP',
					lastName: 'Student',
					email: `schedule-http-${authFixture.studentUserId}@example.test`,
					role: Role.STUDENT,
				},
			],
		});
		await prisma.accountSession.createMany({
			data: [
				{
					userId: authFixture.managerUserId,
					sessionId: authFixture.managerSessionId,
				},
				{
					userId: authFixture.studentUserId,
					sessionId: authFixture.studentSessionId,
				},
			],
		});

		server = createApp().listen(0, '127.0.0.1');
		await new Promise<void>((resolve, reject) => {
			server.once('listening', resolve);
			server.once('error', reject);
		});
		const address = server.address() as AddressInfo;
		baseUrl = `http://127.0.0.1:${address.port}`;
	});

	afterAll(async () => {
		if (server) {
			await new Promise<void>((resolve, reject) => {
				server.close((error) => (error ? reject(error) : resolve()));
			});
		}
		await prisma.user.deleteMany({
			where: {
				id: {
					in: [authFixture.managerUserId, authFixture.studentUserId],
				},
			},
		});
		await prisma.$disconnect();
	});

	it('passes through auth and rejects an invalid availability payload with the API error envelope', async () => {
		const response = await fetch(`${baseUrl}/schedule/availability-check`, {
			method: 'POST',
			headers: {
				authorization: `Bearer ${tokenForSession(authFixture.managerSessionId)}`,
				'content-type': 'application/json',
			},
			body: JSON.stringify({ intent: 'event_create' }),
		});

		expect(response.status).toBe(400);
		await expect(response.json()).resolves.toEqual({
			success: false,
			error: 'Invalid input',
		});
	});

	it('allows a student request to reach lesson_self_book payload validation', async () => {
		authFixture.currentUserId = authFixture.studentUserId;

		try {
			const response = await fetch(
				`${baseUrl}/schedule/availability-check`,
				{
					method: 'POST',
					headers: {
						authorization: `Bearer ${tokenForSession(authFixture.studentSessionId)}`,
						'content-type': 'application/json',
					},
					body: JSON.stringify({ intent: 'lesson_self_book' }),
				},
			);

			expect(response.status).toBe(400);
			await expect(response.json()).resolves.toEqual({
				success: false,
				error: 'Invalid input',
			});
		} finally {
			authFixture.currentUserId = authFixture.managerUserId;
		}
	});

	it('returns lessons overlapping the selected Warsaw week over HTTP', async () => {
		const instructorUserId = crypto.randomUUID();
		const schoolId = crypto.randomUUID();
		const [crossing, monday] = await prisma.$transaction(async (db) => {
			const { id: studentId } = await db.studentProfile.create({
				data: { userId: authFixture.studentUserId },
			});
			const { id: instructorId } = await db.instructorProfile.create({
				data: {
					licenseNumber: instructorUserId,
					user: {
						create: {
							id: instructorUserId,
							role: Role.INSTRUCTOR,
							firstName: 'Week',
							lastName: 'Boundary',
							email: `week-${instructorUserId}@example.test`,
						},
					},
				},
			});
			const school = await db.drivingSchool.create({
				data: {
					id: schoolId,
					name: 'Week boundary',
					ownerId: authFixture.managerUserId,
					vehicles: {
						create: {
							name: 'School car',
							registrationNumber: 'WEEK14',
						},
					},
					courses: {
						create: {
							name: 'Practical',
							category: 'B',
							kind: 'PRACTICAL',
							totalHours: 30,
							courseType: { connect: { code: 'B' } },
						},
					},
				},
				include: { vehicles: true, courses: true },
			});
			const lesson = {
				studentId,
				instructorId,
				courseId: school.courses[0]!.id,
				vehicleId: school.vehicles[0]!.id,
				lessonType: 'PRACTICE' as const,
			};
			// Warsaw: Sun 23:30–Mon 00:30 and Mon 00:30–01:30.
			const crossing = await db.lesson.create({
				data: {
					...lesson,
					startTime: new Date('2026-07-12T21:30:00Z'),
					endTime: new Date('2026-07-12T22:30:00Z'),
				},
			});
			const monday = await db.lesson.create({
				data: {
					...lesson,
					startTime: crossing.endTime,
					endTime: new Date('2026-07-12T23:30:00Z'),
				},
			});
			return [crossing, monday] as const;
		});

		authFixture.currentUserId = authFixture.studentUserId;
		try {
			async function lessonIds(dateFrom: string, dateTo: string) {
				const response = await fetch(
					`${baseUrl}/schedule/me?dateFrom=${dateFrom}&dateTo=${dateTo}`,
					{
						headers: {
							authorization: `Bearer ${tokenForSession(authFixture.studentSessionId)}`,
						},
					},
				);
				expect(response.status).toBe(200);
				const json = (await response.json()) as {
					data: { items: { id: string }[] };
				};
				return json.data.items.map((item) => item.id);
			}
			expect(await lessonIds('2026-07-13', '2026-07-19')).toEqual([
				crossing.id,
				monday.id,
			]);
			expect(await lessonIds('2026-07-06', '2026-07-12')).toEqual([
				crossing.id,
			]);
		} finally {
			authFixture.currentUserId = authFixture.managerUserId;
			await prisma.lesson.deleteMany({
				where: { id: { in: [crossing.id, monday.id] } },
			});
			await prisma.drivingSchool.delete({ where: { id: schoolId } });
			await prisma.user.delete({ where: { id: instructorUserId } });
		}
	});

	it('scopes both lessons and events of one instructor to the requested school', async () => {
		const instructorUserId = crypto.randomUUID();
		const schoolIds = [crypto.randomUUID(), crypto.randomUUID()];
		const startTime = new Date('2026-07-13T09:00:00Z');
		const { instructorId, bookings } = await prisma.$transaction(
			async (db) => {
				const instructor = await db.instructorProfile.create({
					data: {
						licenseNumber: instructorUserId,
						user: {
							create: {
								id: instructorUserId,
								role: Role.INSTRUCTOR,
								firstName: 'Jan',
								lastName: 'Grafik',
								email: `schedule-day-${instructorUserId}@example.test`,
							},
						},
					},
				});
				const student = await db.studentProfile.upsert({
					where: { userId: authFixture.studentUserId },
					create: { userId: authFixture.studentUserId },
					update: {},
				});
				const bookings: Array<{ lessonId: string; eventId: string }> =
					[];
				for (const [index, schoolId] of schoolIds.entries()) {
					const school = await db.drivingSchool.create({
						data: {
							id: schoolId,
							ownerId: authFixture.managerUserId,
							name: `Day school ${index}`,
							courses: {
								create: {
									name: 'Course',
									category: 'B',
									kind: 'PRACTICAL',
									totalHours: 30,
									courseType: { connect: { code: 'B' } },
								},
							},
						},
						include: { courses: true },
					});
					const start = new Date(
						startTime.getTime() + index * 3_600_000,
					);
					const end = new Date(start.getTime() + 3_600_000);
					const lesson = await db.lesson.create({
						data: {
							courseId: school.courses[0]!.id,
							studentId: student.id,
							instructorId: instructor.id,
							lessonType: 'THEORY',
							startTime: start,
							endTime: end,
						},
					});
					const event = await db.instructorEvent.create({
						data: {
							instructorId: instructor.id,
							schoolId,
							type: 'THEORY',
							startTime: end,
							endTime: new Date(end.getTime() + 3_600_000),
						},
					});
					bookings.push({ lessonId: lesson.id, eventId: event.id });
				}
				await db.instructorSchool.create({
					data: {
						instructorId: instructor.id,
						schoolId: schoolIds[0]!,
					},
				});
				return { instructorId: instructor.id, bookings };
			},
		);

		try {
			const readSchedule = async (schoolId?: string) => {
				const query = new URLSearchParams({
					instructorId,
					dateFrom: '2026-07-13',
					dateTo: '2026-07-13',
				});
				if (schoolId) query.set('schoolId', schoolId);
				const response = await fetch(`${baseUrl}/schedule?${query}`, {
					headers: {
						authorization: `Bearer ${tokenForSession(authFixture.managerSessionId)}`,
					},
				});
				expect(response.status).toBe(200);
				const json = (await response.json()) as {
					data: { items: { id: string }[] };
				};
				return json.data.items.map((item) => item.id).sort();
			};
			for (const [index, schoolId] of schoolIds.entries()) {
				expect(await readSchedule(schoolId)).toEqual(
					Object.values(bookings[index]!).sort(),
				);
			}
			expect(await readSchedule()).toEqual(
				bookings.flatMap((row) => [row.lessonId, row.eventId]).sort(),
			);
		} finally {
			await prisma.lesson.deleteMany({ where: { instructorId } });
			await prisma.drivingSchool.deleteMany({
				where: { id: { in: schoolIds } },
			});
			await prisma.user.delete({ where: { id: instructorUserId } });
		}
	});
});
