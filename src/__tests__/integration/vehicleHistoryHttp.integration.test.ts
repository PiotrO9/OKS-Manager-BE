import { Role } from '@prisma/client';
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
const outsider = account(Role.MANAGER);
const student = account(Role.STUDENT);
const users = [manager, outsider, student];
const schoolId = randomUUID();
const otherSchoolId = randomUUID();
let server: Server;
let origin: string;
type Payload = Record<string, unknown>;

function request(
	path: string,
	method = 'GET',
	body?: Payload,
	actor: ReturnType<typeof account> | null = manager,
) {
	const headers: Record<string, string> = {
		'Content-Type': 'application/json',
	};
	if (actor) {
		const payload = Buffer.from(
			JSON.stringify({ sub: actor.id, session_id: actor.sessionId }),
		).toString('base64url');
		headers.Authorization = 'Bearer header.' + payload + '.signature';
	}
	return fetch(origin + path, {
		method,
		headers,
		body: body && JSON.stringify(body),
	});
}
async function result(response: Promise<Response>, status = 200) {
	const res = await response;
	const json = await res.json();
	expect(res.status, JSON.stringify(json)).toBe(status);
	return json.data;
}
async function vehicle(
	insuranceDate: string | null = null,
	inspectionDate: string | null = null,
) {
	const id = randomUUID();
	await db.vehicle.create({
		data: {
			id,
			schoolId,
			name: 'Car',
			registrationNumber: id,
			insuranceDate: insuranceDate && new Date(insuranceDate),
			inspectionDate: inspectionDate && new Date(inspectionDate),
		},
	});
	return id;
}
const historyPath = (id: string) => '/vehicles/' + id + '/history';
function document(
	eventDate: string,
	validUntil: string,
	type = 'INSURANCE_RENEWAL',
) {
	return { type, eventDate, validUntil };
}
async function prepare(id: string, entry: ReturnType<typeof document>) {
	const preview = await result(
		request(historyPath(id) + '/preview', 'POST', entry),
	);
	return {
		preview,
		write: {
			...entry,
			clientRequestId: randomUUID(),
			documentVersion: preview.documentVersion,
		},
	};
}
async function write(id: string, entry: Payload) {
	return result(request(historyPath(id), 'POST', entry), 201);
}
async function details(id: string) {
	return result(request('/vehicles/' + id));
}

beforeAll(async () => {
	await db.user.createMany({
		data: users.map(({ id, role }) => ({
			id,
			role,
			email: id + '@example.test',
			firstName: 'Ewa',
			lastName: 'Test',
		})),
	});
	await db.accountSession.createMany({
		data: users.map(({ id, sessionId }) => ({ userId: id, sessionId })),
	});
	await db.drivingSchool.createMany({
		data: [
			{ id: schoolId, name: 'OSK Historia', ownerId: manager.id },
			{ id: otherSchoolId, name: 'Inna OSK', ownerId: outsider.id },
		],
	});
	server = createApp().listen(0, '127.0.0.1');
	await new Promise<void>((resolve, reject) => {
		server.once('listening', resolve);
		server.once('error', reject);
	});
	origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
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
		where: { id: { in: users.map((actor) => actor.id) } },
	});
	await db.$disconnect();
});

describe('vehicle history API', () => {
	it('preserves existing dates and alerts, renews OC, then archives a past policy without changing the new deadline', async () => {
		const id = await vehicle('2001-01-15', '2099-12-01');
		expect(await result(request(historyPath(id)))).toMatchObject({
			entries: [],
			documents: {
				insuranceDate: '2001-01-15',
				inspectionDate: '2099-12-01',
			},
		});
		const alerts = () =>
			result(request('/manager/attention-items?schoolId=' + schoolId));
		expect((await alerts()).items).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					entityId: id,
					type: 'vehicle_document_expired',
				}),
			]),
		);
		const current = await prepare(id, document('2020-06-03', '2099-06-03'));
		expect(current.preview.effect).toBe('UPDATE');
		const receipt = await write(id, current.write);
		expect(receipt).toMatchObject({
			effect: 'UPDATED',
			documents: {
				insuranceDate: '2099-06-03',
				inspectionDate: '2099-12-01',
			},
		});
		const archive = await prepare(id, document('2019-06-03', '2020-06-03'));
		expect(archive.preview).toMatchObject({
			effect: 'ARCHIVE',
			currentValidUntil: '2099-06-03',
		});
		expect(await write(id, archive.write)).toMatchObject({
			effect: 'ARCHIVED',
			documents: receipt.documents,
		});
		const history = await result(request(historyPath(id)));
		expect(
			history.entries.map(
				(entry: { eventDate: string }) => entry.eventDate,
			),
		).toEqual(['2020-06-03', '2019-06-03']);
		expect((await details(id)).insuranceDate.slice(0, 10)).toBe(
			'2099-06-03',
		);
		expect((await alerts()).items).not.toEqual(
			expect.arrayContaining([expect.objectContaining({ entityId: id })]),
		);
	});

	it('protects legacy dates and requires an explicit override when different documents were issued on one day', async () => {
		const id = await vehicle('2030-10-10');
		const old = await prepare(id, document('2024-12-01', '2025-12-01'));
		expect(old.preview.effect).toBe('CHOICE');
		expect(await write(id, old.write)).toMatchObject({
			effect: 'ARCHIVED',
			documents: { insuranceDate: '2030-10-10' },
		});
		const current = await prepare(id, document('2025-12-01', '2031-12-01'));
		await write(id, current.write);
		const sameDay = await prepare(id, document('2025-12-01', '2032-12-01'));
		expect(sameDay.preview.effect).toBe('CHOICE');
		expect(
			await write(id, { ...sameDay.write, applyToDocument: true }),
		).toMatchObject({
			effect: 'UPDATED',
			documents: { insuranceDate: '2032-12-01' },
		});
	});

	it.each(['PATCH', 'POST'])(
		'preserves manual deadline corrections through the %s vehicle endpoint',
		async (method) => {
			const id = await vehicle();
			const current = await prepare(
				id,
				document('2025-06-01', '2026-06-01'),
			);
			await write(id, current.write);
			const edit = (body: Payload) =>
				result(
					request(
						method === 'POST' ? '/vehicles' : '/vehicles/' + id,
						method,
						{ id, name: 'Car', registrationNumber: id, ...body },
					),
				);
			await edit({ insuranceDate: '2027-04-04' });
			await edit({ name: 'Other car name' });
			const older = await prepare(
				id,
				document('2025-04-01', '2026-04-01'),
			);
			expect(older.preview.effect).toBe('ARCHIVE');
			await write(id, older.write);
			expect((await details(id)).insuranceDate.slice(0, 10)).toBe(
				'2027-04-04',
			);
		},
	);

	it('records service entries and keeps separately previewed inspections and OC independent', async () => {
		const id = await vehicle();
		const insurance = await prepare(
			id,
			document('2024-01-01', '2025-01-01'),
		);
		const inspection = await prepare(
			id,
			document('2024-06-01', '2025-06-01', 'INSPECTION'),
		);
		await write(id, insurance.write);
		const updated = await write(id, inspection.write);
		expect(updated.documents).toEqual({
			insuranceDate: '2025-01-01',
			inspectionDate: '2025-06-01',
		});
		for (const type of ['REPAIR', 'TIRE_CHANGE']) {
			expect(
				await write(id, {
					type,
					eventDate: '2024-02-02',
					clientRequestId: randomUUID(),
					note: '  Wymiana części  ',
				}),
			).toMatchObject({
				effect: 'RECORDED',
				entry: { note: 'Wymiana części' },
				documents: updated.documents,
			});
		}
		expect((await result(request(historyPath(id)))).entries).toHaveLength(
			4,
		);
	});

	it('resolves two writers atomically and accepts a refreshed retry', async () => {
		const id = await vehicle();
		const docs = [
			document('2023-02-01', '2024-02-01'),
			document('2025-02-01', '2026-02-01'),
		];
		const writes = await Promise.all(
			docs.map((entry) => prepare(id, entry)),
		);
		const results = await Promise.all(
			writes.map((input) =>
				request(historyPath(id), 'POST', input.write),
			),
		);
		expect(results.map((x) => x.status).sort()).toEqual([201, 409]);
		expect((await result(request(historyPath(id)))).entries).toHaveLength(
			1,
		);
		const losingIndex = results.findIndex((r) => r.status === 409);
		const retry = await prepare(id, docs[losingIndex]!);
		await write(id, {
			...retry.write,
			clientRequestId: writes[losingIndex]!.write.clientRequestId,
		});
		expect(await result(request(historyPath(id)))).toMatchObject({
			documents: { insuranceDate: '2026-02-01' },
			entries: [{ eventDate: '2025-02-01' }, { eventDate: '2023-02-01' }],
		});
	});

	it('returns the original response after a lost response and rejects duplicate keys carrying a different payload', async () => {
		const id = await vehicle();
		const { write: input } = await prepare(
			id,
			document('2023-01-01', '2024-01-01'),
		);
		const original = await write(id, input);
		const next = await prepare(id, document('2024-01-01', '2025-01-01'));
		await write(id, next.write);
		expect(await result(request(historyPath(id), 'POST', input))).toEqual(
			original,
		);
		expect(
			(
				await request(historyPath(id), 'POST', {
					...input,
					note: 'Changed',
				})
			).status,
		).toBe(409);
		expect((await result(request(historyPath(id)))).entries).toHaveLength(
			2,
		);
	});

	it('scopes listing, preview and write to the vehicle school and management role', async () => {
		const id = await vehicle();
		const path = historyPath(id);
		const input = document('2024-01-01', '2025-01-01');
		const entry = {
			type: 'REPAIR',
			eventDate: '2024-05-01',
			clientRequestId: randomUUID(),
		};
		await write(id, entry);
		for (const actor of [outsider, student, null]) {
			for (const req of [
				request(path, 'GET', undefined, actor),
				request(path + '/preview', 'POST', input, actor),
				request(path, 'POST', entry, actor),
			]) {
				const response = await req;
				expect([401, 403, 404]).toContain(response.status);
			}
		}
		const second = await vehicle();
		expect((await result(request(historyPath(second)))).entries).toEqual(
			[],
		);
		expect((await result(request(path))).entries).toHaveLength(1);
	});
	it('paginates tied event dates without duplicates', async () => {
		const id = await vehicle();
		for (let i = 0; i < 27; i++)
			await write(id, {
				type: 'REPAIR',
				eventDate: '2024-11-30',
				clientRequestId: randomUUID(),
				note: String(i),
			});
		const page = await result(request(historyPath(id)));
		expect(page.entries).toHaveLength(25);
		expect(page.nextCursor).toBeTruthy();
		const rest = await result(
			request(historyPath(id) + '?cursor=' + page.nextCursor),
		);
		expect(rest.entries).toHaveLength(2);
		expect(rest.nextCursor).toBeNull();
		expect(
			new Set([...page.entries, ...rest.entries].map((entry) => entry.id))
				.size,
		).toBe(27);
	});
	it.each([
		{
			type: 'INSPECTION',
			eventDate: '2025-02-30',
			validUntil: '2026-02-28',
		},
		{
			type: 'INSURANCE_RENEWAL',
			eventDate: '2025-04-01',
			validUntil: '2025-03-01',
		},
		{ type: 'REPAIR', eventDate: '2025-04-01', validUntil: '2026-04-01' },
		{ type: 'TIRE_CHANGE', eventDate: '2025-04-01', note: 'x'.repeat(501) },
		{ type: 'INSPECTION', eventDate: '2025-04-01' },
	])('rejects invalid entry without mutating deadlines', async (body) => {
		const id = await vehicle('2030-12-25');
		expect(
			(
				await request(historyPath(id), 'POST', {
					clientRequestId: randomUUID(),
					...body,
				})
			).status,
		).toBe(400);
		expect(await result(request(historyPath(id)))).toMatchObject({
			entries: [],
			documents: { insuranceDate: '2030-12-25' },
		});
	});
});
