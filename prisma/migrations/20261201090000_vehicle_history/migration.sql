CREATE TYPE "VehicleHistoryType" AS ENUM ('REPAIR', 'TIRE_CHANGE', 'INSPECTION', 'INSURANCE_RENEWAL');
CREATE TYPE "VehicleHistoryEffect" AS ENUM ('RECORDED', 'UPDATED', 'ARCHIVED');

CREATE TABLE "vehicle_history_entries" (
    "id" UUID PRIMARY KEY,
    "vehicle_id" UUID NOT NULL REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "created_by_user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "type" "VehicleHistoryType" NOT NULL,
    "event_date" DATE NOT NULL,
    "valid_until" DATE,
    "note" VARCHAR(500),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "client_request_id" UUID NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "effect" "VehicleHistoryEffect" NOT NULL,
    "resulting_insurance_date" DATE,
    "resulting_inspection_date" DATE,
    CHECK (
        ("type" IN ('INSPECTION', 'INSURANCE_RENEWAL') AND "valid_until" IS NOT NULL AND "valid_until" >= "event_date" AND "effect" IN ('UPDATED','ARCHIVED'))
        OR ("type" IN ('TIRE_CHANGE', 'REPAIR') AND "valid_until" IS NULL AND "effect" = 'RECORDED')
    )
);
CREATE UNIQUE INDEX "vehicle_history_entries_vehicle_id_client_request_id_key" ON "vehicle_history_entries"("vehicle_id","client_request_id");
CREATE INDEX "idx_vehicle_history_chronology" ON "vehicle_history_entries"("vehicle_id","event_date","created_at","id");
ALTER TABLE "vehicle_history_entries" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON "vehicle_history_entries" FROM anon;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        REVOKE ALL ON "vehicle_history_entries" FROM authenticated;
    END IF;
END $$;
