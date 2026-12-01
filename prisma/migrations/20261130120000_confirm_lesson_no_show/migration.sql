ALTER TYPE "LessonStatus" ADD VALUE 'NO_SHOW';

ALTER TABLE "lessons"
    ADD COLUMN "no_show_confirmed_at" TIMESTAMP(3),
    ADD COLUMN "no_show_confirmed_by_user_id" UUID,
    ADD CONSTRAINT "lessons_no_show_confirmed_by_user_id_fkey"
        FOREIGN KEY ("no_show_confirmed_by_user_id") REFERENCES "users"("id")
        ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "lessons_no_show_confirmation_check"
        CHECK (("status"::text = 'NO_SHOW') = ("no_show_confirmed_at" IS NOT NULL)
            AND ("no_show_confirmed_by_user_id" IS NULL OR "no_show_confirmed_at" IS NOT NULL));
