-- Legacy installments remain unassigned until reviewed by the school.
ALTER TABLE "payments" ADD COLUMN "course_participant_id" UUID;
ALTER TABLE "payments" ADD CONSTRAINT "payments_course_participant_id_fkey"
    FOREIGN KEY ("course_participant_id") REFERENCES "course_participants"("id")
    ON DELETE NO ACTION ON UPDATE CASCADE;
CREATE INDEX "idx_payments_course_participant_id" ON "payments"("course_participant_id");
