ALTER TABLE "school_settings"
    ADD COLUMN "student_cancellation_notice_hours" INTEGER NOT NULL DEFAULT 0,
    ADD CONSTRAINT "school_settings_student_cancellation_notice_hours_check"
        CHECK ("student_cancellation_notice_hours" >= 0);

ALTER TABLE "lessons"
    ADD COLUMN "cancelled_at" TIMESTAMP(3),
    ADD COLUMN "cancelled_by_user_id" UUID,
    ADD CONSTRAINT "lessons_cancelled_by_user_id_fkey"
        FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id")
        ON DELETE SET NULL ON UPDATE CASCADE;
