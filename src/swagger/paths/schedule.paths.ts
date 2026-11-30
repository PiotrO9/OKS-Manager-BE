import { schoolScheduleQuerySchema } from '../../schemas/schedule.schemas';
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
	okDataUnknown,
	scheduleMeQuerySchema,
	scheduleQuerySchema,
	scheduleAvailabilityCheckBodySchema,
	scheduleAvailabilityOptionsBodySchema,
	stdBearerResponses,
} from './shared';

export function registerSchedulePaths(registry: OpenAPIRegistry): void {
	registry.registerPath({
		method: 'get',
		path: '/schedule/school',
		tags: ['Schedule'],
		summary: 'Grafik szkoły z kadrą i niedostępnościami dnia',
		security: [{ bearerAuth: [] }],
		request: { query: schoolScheduleQuerySchema },
		responses: stdBearerResponses({ 200: okDataUnknown('Grafik szkoły') }),
	});
	registry.registerPath({
		method: 'post',
		path: '/schedule/availability-check',
		tags: ['Schedule'],
		summary: 'Sprawdzenie dostępności kandydata bez zapisu',
		description:
			'Dla jazd kursowych issues[].code może wynosić VEHICLE_COURSE_TYPE_MISMATCH (field: vehicleId). Rezerwacja własna bez wolnego zgodnego pojazdu zwraca NO_VEHICLE_AVAILABLE.',
		security: [{ bearerAuth: [] }],
		request: {
			body: {
				content: {
					'application/json': {
						schema: scheduleAvailabilityCheckBodySchema,
					},
				},
			},
		},
		responses: stdBearerResponses({
			200: okDataUnknown('Wynik sprawdzenia dostępności'),
		}),
	});

	registry.registerPath({
		method: 'post',
		path: '/schedule/availability-options',
		tags: ['Schedule'],
		summary: 'Lista dostępnych godzin rozpoczęcia i zakończenia bloku',
		security: [{ bearerAuth: [] }],
		request: {
			body: {
				content: {
					'application/json': {
						schema: scheduleAvailabilityOptionsBodySchema,
					},
				},
			},
		},
		responses: stdBearerResponses({
			200: okDataUnknown('Dostępne opcje godzin dla wybranego dnia'),
		}),
	});

	registry.registerPath({
		method: 'get',
		path: '/schedule/me',
		tags: ['Schedule'],
		summary: 'Harmonogram bieżącego użytkownika',
		description:
			'Zaplanowana jazda praktyczna w harmonogramie kursanta zawiera studentCancellation: deadline (ISO UTC), noticeHours i allowed.',
		security: [{ bearerAuth: [] }],
		request: { query: scheduleMeQuerySchema },
		responses: stdBearerResponses({
			200: okDataUnknown('Harmonogram bieżącego użytkownika'),
		}),
	});

	registry.registerPath({
		method: 'get',
		path: '/schedule',
		tags: ['Schedule'],
		summary: 'Harmonogram managera dla instruktora albo kursanta',
		description:
			'Dla kursanta parametr includeCancelled=true dołącza odwołane jazdy. Pole cancellation zawiera czas odwołania (at) oraz imię i nazwisko autora (by). Brak danych historycznych jest oznaczany wartością null.',
		security: [{ bearerAuth: [] }],
		request: { query: scheduleQuerySchema },
		responses: stdBearerResponses({
			200: okDataUnknown('Harmonogram dla wskazanego filtra'),
		}),
	});
}
