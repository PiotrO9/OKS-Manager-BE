import type { Role } from '@prisma/client';

export type Actor = { id: string; role: Role };

export type SchoolSlotItemDto = {
	instructorId: string;
	instructorFirstName: string;
	instructorLastName: string;
	date: string;
	startTime: string;
	endTime: string;
	availability?: 'available' | 'blocked';
	reasonCode?: 'NO_VEHICLE_FOR_FULL_SLOT';
};

export type ListSchoolSlotsResult = {
	slots: SchoolSlotItemDto[];
	total: number;
};

export type SchoolSlotAccess = {
	id: string;
	slotDurationMinutes: number;
	bookingMaxDaysAhead: number;
	workingDaysMask: number;
	slotMustStartFullHour: boolean;
	planningDuration: {
		defaultMinutes: number;
		minMinutes: number;
		maxMinutes: number;
	};
};

export type InstructorMeta = {
	firstName: string;
	lastName: string;
};

export type BusyInterval = {
	date: string;
	startMin: number;
	endMin: number;
};
