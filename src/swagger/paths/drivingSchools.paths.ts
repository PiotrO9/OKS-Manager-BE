import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
	z,
	createDrivingSchoolBodySchema,
	drivingSchoolIdParamsSchema,
	okDataSchema,
	okDataUnknown,
	schoolAvailabilitySlotsQuerySchema,
	setDefaultVehicleBodySchema,
	stdBearerResponses,
	updateDrivingSchoolBodySchema,
	vehicleDataSchema,
} from './shared';

export function registerDrivingSchoolPaths(registry: OpenAPIRegistry): void {
	// ── Driving schools ──────────────────────────────────────────────────────
	registry.registerPath({
		method: 'get',
		path: '/driving-schools',
		tags: ['Driving schools'],
		summary: 'Lista OSK dla użytkownika',
		security: [{ bearerAuth: [] }],
		responses: stdBearerResponses({
			200: okDataUnknown('Lista szkół'),
		}),
	});

	registry.registerPath({
		method: 'get',
		path: '/driving-schools/default',
		tags: ['Driving schools'],
		summary: 'Domyślna OSK',
		security: [{ bearerAuth: [] }],
		responses: stdBearerResponses({
			200: okDataUnknown('Domyślna szkoła lub null'),
		}),
	});

	registry.registerPath({
		method: 'post',
		path: '/driving-schools',
		tags: ['Driving schools'],
		summary: 'Tworzenie OSK (MANAGER)',
		security: [{ bearerAuth: [] }],
		request: {
			body: {
				content: {
					'application/json': {
						schema: createDrivingSchoolBodySchema,
					},
				},
			},
		},
		responses: stdBearerResponses({
			201: okDataUnknown('Utworzona szkoła'),
		}),
	});

	registry.registerPath({
		method: 'patch',
		path: '/driving-schools/{id}',
		tags: ['Driving schools'],
		summary: 'Aktualizacja OSK (MANAGER)',
		security: [{ bearerAuth: [] }],
		request: {
			params: drivingSchoolIdParamsSchema,
			body: {
				content: {
					'application/json': {
						schema: updateDrivingSchoolBodySchema,
					},
				},
			},
		},
		responses: stdBearerResponses({
			200: okDataUnknown('Zaktualizowana szkoła'),
		}),
	});

	registry.registerPath({
		method: 'patch',
		path: '/driving-schools/{id}/set-default',
		tags: ['Driving schools'],
		summary: 'Ustaw domyślną OSK (MANAGER)',
		security: [{ bearerAuth: [] }],
		request: { params: drivingSchoolIdParamsSchema },
		responses: stdBearerResponses({
			200: okDataSchema('OK', vehicleDataSchema),
		}),
	});

	registry.registerPath({
		method: 'patch',
		path: '/driving-schools/{id}/default-vehicle',
		tags: ['Driving schools'],
		summary: 'Domyślny pojazd dla OSK (MANAGER)',
		security: [{ bearerAuth: [] }],
		request: {
			params: drivingSchoolIdParamsSchema,
			body: {
				content: {
					'application/json': { schema: setDefaultVehicleBodySchema },
				},
			},
		},
		responses: stdBearerResponses({
			200: okDataUnknown('OK'),
		}),
	});

	registry.registerPath({
		method: 'delete',
		path: '/driving-schools/{id}',
		tags: ['Driving schools'],
		summary: 'Soft-delete OSK (MANAGER)',
		security: [{ bearerAuth: [] }],
		request: { params: drivingSchoolIdParamsSchema },
		responses: stdBearerResponses({
			200: okDataUnknown('OK'),
		}),
	});

	registry.registerPath({
		method: 'get',
		path: '/driving-schools/{id}/availability/slots',
		tags: ['Driving schools'],
		summary:
			'Agregowana lista slotów dostępności instruktorów szkoły (ADMIN, MANAGER, INSTRUCTOR, STUDENT)',
		description:
			'Parametr lessonType jest zarezerwowany (MVP bez wpływu na wynik). excludeMyLessons domyślnie true dla STUDENT. courseId ogranicza wynik do instruktorów i pojazdów odpowiedniej kategorii. MANAGER lub ADMIN może dodatkowo podać studentUserId uczestnika tego kursu, aby pominąć jego zajęte terminy (jazdy i wydarzenia). includeVehicleConflicts=true wymaga kursanta, kursu i jednego dnia jazd praktycznych w widoku biura. Wynik zawiera również przedziały zablokowane brakiem pojazdu. total obejmuje wtedy oba rodzaje wpisów.',
		security: [{ bearerAuth: [] }],
		request: {
			params: drivingSchoolIdParamsSchema,
			query: schoolAvailabilitySlotsQuerySchema,
		},
		responses: stdBearerResponses({
			200: okDataSchema(
				'slots + total',
				z.object({
					slots: z.array(
						z.object({
							instructorId: z.string().uuid(),
							instructorFirstName: z.string(),
							instructorLastName: z.string(),
							date: z.string(),
							startTime: z.string(),
							endTime: z.string(),
							availability: z
								.enum(['available', 'blocked'])
								.optional(),
							reasonCode: z
								.literal('NO_VEHICLE_FOR_FULL_SLOT')
								.optional(),
						}),
					),
					total: z.number().int(),
				}),
			),
		}),
	});
}
