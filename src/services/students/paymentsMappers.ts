import type {
	CoursePaymentTotalsDto,
	StudentPaymentItemDto,
	StudentPaymentPlanDto,
	StudentPaymentsDto,
	StudentPaymentsSummaryDto,
} from './types';

export const emptyPaymentsSummary: StudentPaymentsSummaryDto = {
	paidAmount: '0.00',
	unpaidAmount: '0.00',
	overdueAmount: '0.00',
	overdueCount: 0,
	nextDueDate: null,
	currency: 'PLN',
};

function todayUtcStart(): Date {
	const now = new Date();
	return new Date(
		Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
	);
}

function formatAmount(value: number): string {
	return value.toFixed(2);
}

function summarizeCoursePayments(
	payments: StudentPaymentItemDto[],
	currency: string,
	today: Date,
): CoursePaymentTotalsDto {
	let paidAmount = 0;
	let unpaidAmount = 0;
	let overdueAmount = 0;
	let overdueCount = 0;
	let nextDueDate: string | null = null;
	let nextDueTime = Number.POSITIVE_INFINITY;

	for (const payment of payments) {
		const amount = Number(payment.amount);

		if (!Number.isFinite(amount)) {
			continue;
		}

		if (payment.status === 'PAID') {
			paidAmount += amount;
			continue;
		}

		unpaidAmount += amount;

		if (!payment.dueDate) {
			continue;
		}

		const dueDate = new Date(payment.dueDate);

		if (Number.isNaN(dueDate.getTime())) {
			continue;
		}

		if (dueDate < today) {
			overdueAmount += amount;
			overdueCount += 1;
		} else if (dueDate.getTime() < nextDueTime) {
			nextDueTime = dueDate.getTime();
			nextDueDate = payment.dueDate;
		}
	}

	return {
		paidAmount: formatAmount(paidAmount),
		unpaidAmount: formatAmount(unpaidAmount),
		overdueAmount: formatAmount(overdueAmount),
		overdueCount,
		nextDueDate,
		currency,
	};
}

export function buildPaymentsDto(
	payments: StudentPaymentItemDto[],
	paymentPlans: StudentPaymentPlanDto[],
	schoolScoped: boolean,
	includeUnassigned: boolean,
): StudentPaymentsDto {
	const today = todayUtcStart();
	const owned = payments.filter((payment) => !payment.unassigned);
	const primaryCurrency =
		owned[0]?.currency ?? paymentPlans[0]?.currency ?? 'PLN';
	const summary: StudentPaymentsSummaryDto = summarizeCoursePayments(
		owned.filter((payment) => payment.currency === primaryCurrency),
		primaryCurrency,
		today,
	);
	if (schoolScoped) {
		const currencies = new Set(paymentPlans.map((plan) => plan.currency));
		if (!currencies.size) currencies.add('PLN');
		summary.byCurrency = [...currencies].sort().map((currency) =>
			summarizeCoursePayments(
				owned.filter((payment) => payment.currency === currency),
				currency,
				today,
			),
		);
		const ambiguousOverdue = payments.some(
			(payment) =>
				payment.unassigned &&
				payment.status !== 'PAID' &&
				payment.dueDate !== null &&
				new Date(payment.dueDate) < today,
		);
		summary.schoolOverdue = ambiguousOverdue
			? null
			: summary.byCurrency.map(({ overdueAmount: amount, currency }) => ({
					amount,
					currency,
				}));
	}
	return {
		payments: includeUnassigned ? payments : owned,
		paymentPlans,
		summary,
	};
}

export function parseDateOnly(value: string | null | undefined): Date | null {
	if (!value) {
		return null;
	}

	return new Date(`${value}T00:00:00.000Z`);
}
