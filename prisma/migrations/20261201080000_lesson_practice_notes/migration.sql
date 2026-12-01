CREATE TABLE "lesson_practice_notes" (
    "lesson_id" UUID PRIMARY KEY REFERENCES "lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "author_user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "text" VARCHAR(500) NOT NULL CHECK (btrim("text") <> ''),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL
);

ALTER TABLE "lesson_practice_notes" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON "lesson_practice_notes" FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON "lesson_practice_notes" FROM authenticated;
    END IF;
END $$;
