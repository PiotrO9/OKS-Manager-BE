import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
	assignStudentDrivingSchoolBodySchema,
	assignStudentToCourseBodySchema,
	createStudentPaymentBodySchema,
	listStudentsQuerySchema,
	markStudentPaymentPaidBodySchema,
	markStudentPaymentUnpaidBodySchema,
	okDataSchema,
	okDataUnknown,
	patchCourseParticipantStatusBodySchema,
	patchStudentBodySchema,
	patchStudentPkkBodySchema,
	stdBearerResponses,
	studentCourseParamsSchema,
	studentDetailParamsSchema,
	studentDetailQuerySchema,
	studentEventsQuerySchema,
	studentPaymentParamsSchema,
	studentPaymentsQuerySchema,
	studentProcessStatusQuerySchema,
	studentUserIdParamsSchema,
	updateStudentPaymentBodySchema,
	z,
} from './shared';

const studentPaymentsDataSchema = z.object({
	payments: z.array(z.unknown()),
	paymentPlans: z.array(
		z.object({
			id: z.string().uuid(),
			courseId: z.string().uuid(),
			courseName: z.string(),
			currency: z.string(),
		}),
	),
	summary: z.unknown(),
});

export function registerStudentPaths(registry: OpenAPIRegistry): void {
	registry.registerPath({
		method: 'get',
		path: '/students/{userId}/courses/{courseId}/practice-summary',
		tags: ['Students'],
		summary: 'Bilans minut praktyki kursanta na wybranym kursie',
		security: [{ bearerAuth: [] }],
		request: { params: studentCourseParamsSchema },
		responses: stdBearerResponses({
			200: okDataSchema(
				'Bilans pakietu jazd',
				z.object({
					courseId: z.string().uuid(),
					canBook: z.boolean(),
					planningDuration: z
						.object({
							defaultMinutes: z.number().int(),
							minMinutes: z.number().int(),
							maxMinutes: z.number().int(),
						})
						.nullable(),
					totalMinutes: z.number().nullable(),
					completedMinutes: z.number().nullable(),
					scheduledMinutes: z.number().nullable(),
					pendingSettlementMinutes: z.number().nullable(),
					noShowMinutes: z.number().nullable(),
					remainingMinutes: z.number().nullable(),
				}),
			),
		}),
	});

	// ── Students ─────────────────────────────────────────────────────────────
	registry.registerPath({
		method: 'get',
		path: '/students',
		tags: ['Students'],
		summary:
			'Lista kursantów z wyszukiwaniem, szybkimi i zaawansowanymi filtrami',
		description:
			'search: słowa wyszukiwane w imieniu, nazwisku, e-mailu, telefonie i PKK (bez rozróżniania wielkości liter). view: all, without-pkk, without-course, overdue, without-lesson. filters: JSON z maksymalnie 8 regułami Pole/Warunek/Wartość, np. [{"field":"isActive","operator":"neq","value":false},{"field":"courseId","operator":"neq","value":"00000000-0000-4000-8000-000000000000"}]. Dozwolone pola: firstName, lastName, email, phone, pkkNumber, isActive, courseId, hasOverduePayments, hasUpcomingLesson, createdAt. Wymagane schoolId lub courseId; przy samym courseId szkoła wynika z kursu. Warstwy schoolId, courseId, search, view i filters łączą się przez AND przed count i paginacją.',
		security: [{ bearerAuth: [] }],
		request: { query: listStudentsQuerySchema },
		responses: stdBearerResponses({
			200: okDataUnknown('Paginowana lista'),
		}),
	});

	registry.registerPath({
		method: 'get',
		path: '/students/{userId}',
		tags: ['Students'],
		summary: 'Szczegóły kursanta (STUDENT — własny profil)',
		security: [{ bearerAuth: [] }],
		request: {
			params: studentDetailParamsSchema,
			query: studentDetailQuerySchema,
		},
		responses: stdBearerResponses({
			200: okDataUnknown('Szczegóły'),
		}),
	});

	registry.registerPath({
		method: 'get',
		path: '/students/{userId}/events',
		tags: ['Students'],
		summary:
			'Wydarzenia instruktora przypisane do kursanta (tylko aktywne; opcjonalny zakres dat; schoolId opcjonalne przy jednej OSK)',
		security: [{ bearerAuth: [] }],
		request: {
			params: studentDetailParamsSchema,
			query: studentEventsQuerySchema,
		},
		responses: stdBearerResponses({
			200: okDataUnknown('Lista eventów (data.events)'),
		}),
	});

	registry.registerPath({
		method: 'get',
		path: '/students/{userId}/process-status',
		tags: ['Students'],
		summary: 'Status procesu kursanta (checklista onboardingu)',
		description:
			'Zwraca dynamicznie wyliczona liste krokow procesu kursanta dla aktualnej OSK kursanta lub jawnie podanego zakresu schoolId. Platnosci pomijamy w v1, bo obecny model nie przypisuje platnosci do konkretnego kursanta.',
		security: [{ bearerAuth: [] }],
		request: {
			params: studentDetailParamsSchema,
			query: studentProcessStatusQuerySchema,
		},
		responses: stdBearerResponses({
			200: okDataUnknown('Checklista krokow procesu kursanta'),
		}),
	});

	registry.registerPath({
		method: 'get',
		path: '/students/{userId}/payments',
		tags: ['Students'],
		summary: 'Historia opĹ‚at kursanta',
		description:
			'Zwraca data.payments, data.paymentPlans i data.summary. paymentPlans zawiera {id, courseId, courseName, currency} dla planów kursów przypisanych kursantowi, również gdy nie ma jeszcze żadnej opłaty; lista płatności może wtedy być pusta. Dla INSTRUCTOR/MANAGER/ADMIN brak schoolId wybiera aktualną szkołę kursanta; jawne schoolId ogranicza plany i opłaty do wskazanej OSK, również historycznej; dla STUDENT dozwolony jest tylko własny userId.',
		security: [{ bearerAuth: [] }],
		request: {
			params: studentDetailParamsSchema,
			query: studentPaymentsQuerySchema,
		},
		responses: stdBearerResponses({
			200: okDataSchema(
				'Opłaty i plany lub samo podsumowanie dla view=summary',
				z.union([
					studentPaymentsDataSchema,
					z.object({
						summary: z.object({
							schoolOverdue: z
								.array(
									z.object({
										amount: z.string(),
										currency: z.string(),
									}),
								)
								.nullable(),
						}),
					}),
				]),
			),
		}),
	});

	registry.registerPath({
		method: 'post',
		path: '/students/{userId}/payments',
		tags: ['Students'],
		description:
			'Szkoła wynika z planu płatności i kursu. Opcjonalne schoolId musi być zgodne. Sprawdzane są uczestnictwo kursanta i właściciel szkoły.',
		summary: 'Utworzenie płatności kursanta (MANAGER)',
		security: [{ bearerAuth: [] }],
		request: {
			params: studentUserIdParamsSchema,
			body: {
				content: {
					'application/json': {
						schema: createStudentPaymentBodySchema,
					},
				},
			},
		},
		responses: stdBearerResponses({
			201: okDataSchema('Utworzona płatność', studentPaymentsDataSchema),
		}),
	});

	registry.registerPath({
		method: 'patch',
		path: '/students/{userId}/payments/{paymentId}',
		tags: ['Students'],
		summary: 'Aktualizacja płatności kursanta (MANAGER)',
		description:
			'Pole assignToStudent: true przypisuje nieprzypisaną ratę do uczestnictwa tej osoby w kursie. Przypisanie i edycja to osobne żądania.',
		security: [{ bearerAuth: [] }],
		request: {
			params: studentPaymentParamsSchema,
			body: {
				content: {
					'application/json': {
						schema: updateStudentPaymentBodySchema,
					},
				},
			},
		},
		responses: stdBearerResponses({
			200: okDataSchema(
				'Zaktualizowana płatność',
				studentPaymentsDataSchema,
			),
		}),
	});

	registry.registerPath({
		method: 'patch',
		path: '/students/{userId}/payments/{paymentId}/mark-paid',
		tags: ['Students'],
		summary: 'Oznaczenie płatności jako opłaconej (MANAGER)',
		security: [{ bearerAuth: [] }],
		request: {
			params: studentPaymentParamsSchema,
			body: {
				content: {
					'application/json': {
						schema: markStudentPaymentPaidBodySchema,
					},
				},
			},
		},
		responses: stdBearerResponses({
			200: okDataSchema(
				'Płatność oznaczona jako opłacona',
				studentPaymentsDataSchema.extend({ alreadyPaid: z.boolean() }),
			),
		}),
	});

	registry.registerPath({
		method: 'patch',
		path: '/students/{userId}/payments/{paymentId}/mark-unpaid',
		tags: ['Students'],
		summary: 'Cofnięcie oznaczenia płatności jako opłaconej (MANAGER)',
		security: [{ bearerAuth: [] }],
		request: {
			params: studentPaymentParamsSchema,
			body: {
				content: {
					'application/json': {
						schema: markStudentPaymentUnpaidBodySchema,
					},
				},
			},
		},
		responses: stdBearerResponses({
			200: okDataSchema(
				'Płatność oznaczona jako nieopłacona',
				studentPaymentsDataSchema,
			),
		}),
	});

	registry.registerPath({
		method: 'patch',
		path: '/students/{userId}',
		tags: ['Students'],
		summary: 'Notatki kursanta (INSTRUCTOR)',
		security: [{ bearerAuth: [] }],
		request: {
			params: studentUserIdParamsSchema,
			body: {
				content: {
					'application/json': { schema: patchStudentBodySchema },
				},
			},
		},
		responses: stdBearerResponses({
			200: okDataUnknown('OK'),
		}),
	});

	registry.registerPath({
		method: 'patch',
		path: '/students/{userId}/driving-school',
		tags: ['Students'],
		summary: 'Przypisanie OSK (MANAGER)',
		security: [{ bearerAuth: [] }],
		request: {
			params: studentUserIdParamsSchema,
			body: {
				content: {
					'application/json': {
						schema: assignStudentDrivingSchoolBodySchema,
					},
				},
			},
		},
		responses: stdBearerResponses({
			200: okDataUnknown('OK'),
		}),
	});

	registry.registerPath({
		method: 'patch',
		path: '/students/{userId}/pkk',
		tags: ['Students'],
		summary: 'Numer PKK (INSTRUCTOR)',
		security: [{ bearerAuth: [] }],
		request: {
			params: studentUserIdParamsSchema,
			body: {
				content: {
					'application/json': { schema: patchStudentPkkBodySchema },
				},
			},
		},
		responses: stdBearerResponses({
			200: okDataUnknown('OK'),
		}),
	});

	registry.registerPath({
		method: 'post',
		path: '/students/{userId}/courses',
		tags: ['Students'],
		summary: 'Zapis na kurs (INSTRUCTOR)',
		security: [{ bearerAuth: [] }],
		request: {
			params: studentUserIdParamsSchema,
			body: {
				content: {
					'application/json': {
						schema: assignStudentToCourseBodySchema,
					},
				},
			},
		},
		responses: stdBearerResponses({
			200: okDataUnknown('OK'),
		}),
	});

	registry.registerPath({
		method: 'patch',
		path: '/students/{userId}/courses/{courseId}/status',
		tags: ['Students'],
		summary: 'Status uczestnictwa na kursie (INSTRUCTOR)',
		security: [{ bearerAuth: [] }],
		request: {
			params: studentCourseParamsSchema,
			body: {
				content: {
					'application/json': {
						schema: patchCourseParticipantStatusBodySchema,
					},
				},
			},
		},
		responses: stdBearerResponses({
			200: okDataUnknown('OK'),
		}),
	});
}
