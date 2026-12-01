import { createHash } from 'node:crypto';
import { Prisma, type VehicleHistoryEntry } from '@prisma/client';
import { getPrisma } from '../../lib/prisma';
import { AppError } from '../../lib/http/AppError';
import type {
	HistoryCreateInput,
	HistoryPreviewInput,
} from '../../schemas/vehicleHistory.schemas';

type Tx = Prisma.TransactionClient;
const pageSize = 25;
const chronology = [
	{ eventDate: 'desc' },
	{ createdAt: 'desc' },
	{ id: 'desc' },
] satisfies Prisma.VehicleHistoryEntryOrderByWithRelationInput[];
const publicFields = {
	id: true,
	type: true,
	eventDate: true,
	validUntil: true,
	note: true,
	createdAt: true,
} satisfies Prisma.VehicleHistoryEntrySelect;
type Entry = Prisma.VehicleHistoryEntryGetPayload<{
	select: typeof publicFields;
}>;
type Deadlines = { inspectionDate: Date | null; insuranceDate: Date | null };

function dateOnly(date: Date | null) {
	return date?.toISOString().slice(0, 10) ?? null;
}
function dates(vehicle: Deadlines) {
	return {
		insuranceDate: dateOnly(vehicle.insuranceDate),
		inspectionDate: dateOnly(vehicle.inspectionDate),
	};
}
function entry(row: Entry) {
	return {
		id: row.id,
		type: row.type,
		eventDate: dateOnly(row.eventDate)!,
		validUntil: dateOnly(row.validUntil),
		note: row.note,
		createdAt: row.createdAt.toISOString(),
	};
}
function digest(parts: unknown[]) {
	return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
async function loadVehicle(tx: Tx, userId: string, id: string) {
	const vehicle = await tx.vehicle.findFirst({
		where: {
			id,
			isActive: true,
			school: { ownerId: userId, deletedAt: null },
		},
		select: { insuranceDate: true, inspectionDate: true },
	});
	if (!vehicle) throw AppError.notFound('Vehicle not found');
	return vehicle;
}
export async function listVehicleHistory(
	userId: string,
	vehicleId: string,
	cursor?: string,
) {
	return getPrisma().$transaction(
		async (tx) => {
			const vehicle = await loadVehicle(tx, userId, vehicleId);
			if (
				cursor &&
				!(await tx.vehicleHistoryEntry.findFirst({
					where: { vehicleId, id: cursor },
					select: { id: true },
				}))
			)
				throw AppError.badRequest('Invalid history cursor');
			const rows = await tx.vehicleHistoryEntry.findMany({
				where: { vehicleId },
				orderBy: chronology,
				take: pageSize + 1,
				...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
				select: publicFields,
			});
			return {
				entries: rows.slice(0, pageSize).map(entry),
				nextCursor:
					rows.length > pageSize ? rows[pageSize - 1]!.id : null,
				documents: dates(vehicle),
			};
		},
		{ isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
	);
}

export function previewEffect(
	input: HistoryPreviewInput,
	lastEventDate: string | null,
	currentValidUntil: string | null,
): 'UPDATE' | 'ARCHIVE' | 'CHOICE' {
	if (lastEventDate) {
		if (input.eventDate < lastEventDate) return 'ARCHIVE';
		if (input.eventDate === lastEventDate)
			return input.validUntil === currentValidUntil
				? 'ARCHIVE'
				: 'CHOICE';
	} else if (currentValidUntil && input.validUntil < currentValidUntil)
		return 'CHOICE';
	return 'UPDATE';
}
async function preview(
	tx: Tx,
	vehicleId: string,
	vehicle: Deadlines,
	input: HistoryPreviewInput,
) {
	const last = await tx.vehicleHistoryEntry.findFirst({
		where: { vehicleId, type: input.type, effect: 'UPDATED' },
		orderBy: chronology,
		select: { id: true, eventDate: true },
	});
	const currentValidUntil = dateOnly(
		input.type === 'INSPECTION'
			? vehicle.inspectionDate
			: vehicle.insuranceDate,
	);
	const effect = previewEffect(
		input,
		dateOnly(last?.eventDate ?? null),
		currentValidUntil,
	);
	const documentVersion = digest([
		vehicleId,
		input.type,
		input.eventDate,
		input.validUntil,
		currentValidUntil,
		last?.id ?? null,
	]);
	return { effect, currentValidUntil, documentVersion };
}
export function previewVehicleHistory(
	userId: string,
	vehicleId: string,
	input: HistoryPreviewInput,
) {
	return getPrisma().$transaction(
		async (tx) =>
			preview(
				tx,
				vehicleId,
				await loadVehicle(tx, userId, vehicleId),
				input,
			),
		{ isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
	);
}

function result(row: VehicleHistoryEntry) {
	return {
		entry: entry(row),
		effect: row.effect,
		documents: dates({
			insuranceDate: row.resultingInsuranceDate,
			inspectionDate: row.resultingInspectionDate,
		}),
	};
}
export function createVehicleHistory(
	userId: string,
	vehicleId: string,
	input: HistoryCreateInput,
) {
	return getPrisma().$transaction(
		async (tx) => {
			// Serialize document edits, disablement and retries on the same vehicle.
			const [vehicle] = await tx.$queryRaw<Deadlines[]>`
				SELECT v.insurance_date AS "insuranceDate", v.inspection_date AS "inspectionDate"
				FROM vehicles v JOIN driving_schools s ON s.id = v.school_id
				WHERE v.id = ${vehicleId}::uuid AND s.owner_id = ${userId}::uuid
					AND v.is_active AND s.deleted_at IS NULL
				FOR UPDATE OF v FOR SHARE OF s
			`;
			if (!vehicle) throw AppError.notFound('Vehicle not found');
			const document = 'validUntil' in input ? input : null;
			const requestHash = digest([
				userId,
				input.type,
				input.eventDate,
				input.note || null,
				document?.validUntil ?? null,
				document?.applyToDocument ?? false,
			]);
			const existing = await tx.vehicleHistoryEntry.findUnique({
				where: {
					vehicleId_clientRequestId: {
						vehicleId,
						clientRequestId: input.clientRequestId,
					},
				},
			});
			if (existing) {
				if (existing.requestHash !== requestHash)
					throw AppError.conflict(
						'Identyfikator zapisu został już wykorzystany dla innego wpisu.',
					).withCode('HISTORY_REQUEST_REUSED');
				return { status: 200, data: result(existing) };
			}
			let effect: VehicleHistoryEntry['effect'] = 'RECORDED';
			if (document) {
				const decision = await preview(
					tx,
					vehicleId,
					vehicle,
					document,
				);
				if (document.documentVersion !== decision.documentVersion)
					throw AppError.conflict(
						'Stan dokumentu uległ zmianie. Sprawdź aktualny podgląd.',
					).withCode('VEHICLE_DOCUMENT_CHANGED');
				effect =
					decision.effect === 'UPDATE' ||
					(decision.effect === 'CHOICE' && document.applyToDocument)
						? 'UPDATED'
						: 'ARCHIVED';
				if (effect === 'UPDATED') {
					const field =
						document.type === 'INSPECTION'
							? 'inspectionDate'
							: 'insuranceDate';
					vehicle[field] = new Date(document.validUntil);
					await tx.vehicle.update({
						where: { id: vehicleId },
						data: { [field]: vehicle[field] },
						select: { id: true },
					});
				}
			}
			const saved = await tx.vehicleHistoryEntry.create({
				data: {
					vehicleId,
					createdByUserId: userId,
					clientRequestId: input.clientRequestId,
					requestHash,
					effect,
					type: input.type,
					eventDate: new Date(input.eventDate),
					validUntil: document ? new Date(document.validUntil) : null,
					note: input.note || null,
					resultingInsuranceDate: vehicle.insuranceDate,
					resultingInspectionDate: vehicle.inspectionDate,
				},
			});
			return { status: 201, data: result(saved) };
		},
		{ isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
	);
}
