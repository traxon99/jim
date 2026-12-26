CREATE TABLE "garmin_key_attempts" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"window_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "garmin_key_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "garmin_connections" ADD COLUMN "api_key_enc" text;--> statement-breakpoint
ALTER TABLE "garmin_connections" ADD COLUMN "pull_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "garmin_connections" ADD COLUMN "pulled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "garmin_key_attempts" ADD CONSTRAINT "garmin_key_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;