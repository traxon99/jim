CREATE TABLE "partner_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"session_exercise_id" uuid NOT NULL,
	"exercise_id" uuid NOT NULL,
	"partner_name" text NOT NULL,
	"set_index" integer NOT NULL,
	"weight" numeric(7, 2),
	"reps" integer,
	"completed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"device_id" text DEFAULT '' NOT NULL,
	"deleted_at" timestamp with time zone,
	"server_seq" bigint DEFAULT nextval('sync_seq') NOT NULL
);
--> statement-breakpoint
ALTER TABLE "partner_sets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "partner_name" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "show_partner_mode" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "partner_sets" ADD CONSTRAINT "partner_sets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_sets" ADD CONSTRAINT "partner_sets_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_sets" ADD CONSTRAINT "partner_sets_session_exercise_id_session_exercises_id_fk" FOREIGN KEY ("session_exercise_id") REFERENCES "public"."session_exercises"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_sets" ADD CONSTRAINT "partner_sets_exercise_id_exercises_id_fk" FOREIGN KEY ("exercise_id") REFERENCES "public"."exercises"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partner_sets_server_seq" ON "partner_sets" USING btree ("server_seq");--> statement-breakpoint
CREATE INDEX "partner_sets_user_seq" ON "partner_sets" USING btree ("user_id","server_seq");--> statement-breakpoint
CREATE INDEX "partner_sets_session" ON "partner_sets" USING btree ("session_id");--> statement-breakpoint
CREATE POLICY "partner_sets_select_own" ON "partner_sets" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("partner_sets"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "partner_sets_insert_own" ON "partner_sets" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("partner_sets"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "partner_sets_update_own" ON "partner_sets" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("partner_sets"."user_id" = (select auth.uid())) WITH CHECK ("partner_sets"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "partner_sets_delete_own" ON "partner_sets" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("partner_sets"."user_id" = (select auth.uid()));