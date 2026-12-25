CREATE TABLE "garmin_activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"activity_id" text NOT NULL,
	"kind" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"duration_seconds" integer NOT NULL,
	"average_heart_rate" integer,
	"max_heart_rate" integer,
	"calories" integer,
	"distance_meters" double precision,
	"device_name" text,
	"samples" jsonb,
	"session_id" uuid,
	"matched_by_user" boolean DEFAULT false NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "garmin_activities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "garmin_connections" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"garmin_user_id" text NOT NULL,
	"access_token_enc" text,
	"refresh_token_enc" text,
	"expires_at" timestamp with time zone,
	"refresh_expires_at" timestamp with time zone,
	"workout_heart_rate" boolean DEFAULT true NOT NULL,
	"readiness" boolean DEFAULT true NOT NULL,
	"cardio_kinds" text[] DEFAULT '{run,ride,swim,row,elliptical,stairs}'::text[] NOT NULL,
	"bodyweight" boolean DEFAULT true NOT NULL,
	"claude_consent_at" timestamp with time zone,
	"last_data_at" timestamp with time zone,
	"signed_out_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "garmin_connections_garmin_user_id_unique" UNIQUE("garmin_user_id")
);
--> statement-breakpoint
ALTER TABLE "garmin_connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "garmin_days" (
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"sleep_seconds" integer,
	"deep_seconds" integer,
	"light_seconds" integer,
	"rem_seconds" integer,
	"awake_seconds" integer,
	"sleep_spans" jsonb,
	"hrv" integer,
	"resting_heart_rate" integer,
	"body_battery" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "garmin_days_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
ALTER TABLE "garmin_days" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "garmin_activities" ADD CONSTRAINT "garmin_activities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garmin_activities" ADD CONSTRAINT "garmin_activities_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garmin_connections" ADD CONSTRAINT "garmin_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garmin_days" ADD CONSTRAINT "garmin_days_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "garmin_activities_user_activity" ON "garmin_activities" USING btree ("user_id","activity_id");--> statement-breakpoint
CREATE INDEX "garmin_activities_user_started" ON "garmin_activities" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE INDEX "garmin_activities_session" ON "garmin_activities" USING btree ("session_id");