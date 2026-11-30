import type { EventStatus, EventType, LessonType, Role } from '@prisma/client';

export type ScheduleActor = { id: string; role: Role };

export type ScheduleLessonItemDto = {
	cancellation?: {
		at: string | null;
		by: { firstName: string; lastName: string } | null;
	};
	kind: 'lesson';
	studentCancellation?: {
		deadline: string;
		noticeHours: number;
		allowed: boolean;
	};
	id: string;
	type: LessonType;
	status: string;
	startTime: string;
	endTime: string;
	categoryCode?: string | null;
	instructor?: {
		id: string;
		firstName: string;
		lastName: string;
		avatarUrl: string | null;
	};
	student?: {
		id: string;
		firstName: string;
		lastName: string;
		avatarUrl: string | null;
	};
	vehicle?: { id: string; name: string; registrationNumber: string };
	rating?: {
		id: string;
		rating: number;
		comment: string | null;
		createdAt: string;
	} | null;
};

export type ScheduleInstructorEventItemDto = {
	kind: 'instructor_event';
	id: string;
	eventType: EventType;
	type: LessonType;
	status: EventStatus;
	startTime: string;
	endTime: string;
	categoryCode?: string | null;
	capacity: number | null;
	participantCount: number;
	instructor?: {
		id: string;
		firstName: string;
		lastName: string;
		avatarUrl: string | null;
	};
	students?: {
		id: string;
		firstName: string;
		lastName: string;
		avatarUrl: string | null;
	}[];
	vehicle?: { id: string; name: string; registrationNumber: string };
};

export type ScheduleItemDto =
	ScheduleLessonItemDto | ScheduleInstructorEventItemDto;

export type LessonRow = {
	id: string;
	lessonType: LessonType;
	status: string;
	startTime: Date;
	endTime: Date;
	course: {
		category: string;
		courseType: { code: string };
	};
	instructorProfile: {
		id: string;
		user: {
			firstName: string;
			lastName: string;
			profile: { avatarUrl: string | null } | null;
		};
	};
	studentProfile: {
		id: string;
		user: {
			firstName: string;
			lastName: string;
			profile: { avatarUrl: string | null } | null;
		};
	};
	vehicle: {
		id: string;
		name: string;
		registrationNumber: string;
	} | null;
	lessonRating: {
		id: string;
		rating: number;
		comment: string | null;
		createdAt: Date;
	} | null;
};

export type EventRow = {
	id: string;
	type: EventType;
	status: EventStatus;
	startTime: Date;
	endTime: Date;
	course: {
		category: string;
		courseType: { code: string };
	} | null;
	capacity: number | null;
	instructor: {
		id: string;
		user: {
			firstName: string;
			lastName: string;
			profile: { avatarUrl: string | null } | null;
		};
	};
	vehicle: {
		id: string;
		name: string;
		registrationNumber: string;
	} | null;
	participants: {
		student: {
			id: string;
			user: {
				firstName: string;
				lastName: string;
				profile: { avatarUrl: string | null } | null;
			};
		};
	}[];
};
