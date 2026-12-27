import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
	courseIdParamsSchema,
	createCourseBodySchema,
	okDataUnknown,
	patchCourseBodySchema,
	stdBearerResponses,
} from './shared';

export function registerCoursePaths(registry: OpenAPIRegistry): void {
	// ── Courses ──────────────────────────────────────────────────────────────
	registry.registerPath({
		method: 'get',
		path: '/courses',
		tags: ['Courses'],
		summary: 'Lista kursów (MANAGER)',
		security: [{ bearerAuth: [] }],
		responses: stdBearerResponses({
			200: okDataUnknown('Lista kursów'),
		}),
	});

	registry.registerPath({
		method: 'get',
		path: '/courses/{id}',
		tags: ['Courses'],
		summary: 'Szczegóły kursu (MANAGER)',
		security: [{ bearerAuth: [] }],
		request: { params: courseIdParamsSchema },
		responses: stdBearerResponses({
			200: okDataUnknown('Kurs'),
		}),
	});

	registry.registerPath({
		method: 'post',
		path: '/courses',
		tags: ['Courses'],
		summary: 'Utworzenie kursu (MANAGER)',
		description:
			'Pole category jest kodem CourseType. Jeśli podano instructorId, instruktor musi należeć do OSK i mieć uprawnienie do kategorii kursu.',
		security: [{ bearerAuth: [] }],
		request: {
			body: {
				content: {
					'application/json': { schema: createCourseBodySchema },
				},
			},
		},
		responses: stdBearerResponses({
			201: okDataUnknown('Utworzony kurs'),
		}),
	});

	registry.registerPath({
		method: 'patch',
		path: '/courses/{id}',
		tags: ['Courses'],
		summary: 'Aktualizacja kursu (MANAGER)',
		description:
			'Zmiana nazwy wymaga expectedName z odczytu kursu. Nieaktualna nazwa powoduje konflikt HTTP 409. Zmiana instructorId wymaga, aby instruktor należał do OSK i miał uprawnienie do Course.courseTypeId.',
		security: [{ bearerAuth: [] }],
		request: {
			params: courseIdParamsSchema,
			body: {
				content: {
					'application/json': { schema: patchCourseBodySchema },
				},
			},
		},
		responses: stdBearerResponses({
			200: okDataUnknown('OK'),
		}),
	});
	registry.registerPath({
		method: 'delete',
		path: '/courses/{id}',
		tags: ['Courses'],
		summary: 'Usunięcie pustego kursu (MANAGER)',
		description:
			'Kurs z zapisami, zajęciami, wydarzeniami lub planami płatności nie może zostać usunięty.',
		security: [{ bearerAuth: [] }],
		request: { params: courseIdParamsSchema },
		responses: stdBearerResponses({ 200: okDataUnknown('Kurs usunięty') }),
	});
}
