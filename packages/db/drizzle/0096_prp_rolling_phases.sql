ALTER TABLE "dpr_blocks" ADD COLUMN "rolling" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Running blocks become rolling phases (issue #917): their lifts and
-- baselines stay, the planned end goes (ROLLING_PHASE_END in @jim/core), and
-- a new server_seq sends the change to every device.
UPDATE "dpr_blocks" SET "rolling" = true, "ends_at" = '9000-01-01T00:00:00Z', "updated_at" = now(), "server_seq" = nextval('sync_seq') WHERE "status" = 'active' AND "deleted_at" IS NULL;
