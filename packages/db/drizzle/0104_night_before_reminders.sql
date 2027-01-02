CREATE TABLE "night_before_pushes" (
	"user_id" uuid NOT NULL,
	"for_day" date NOT NULL,
	"routine_id" uuid,
	"endpoint" text NOT NULL,
	"remind_at" timestamp with time zone NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "night_before_pushes_user_id_for_day_pk" PRIMARY KEY("user_id","for_day")
);
--> statement-breakpoint
ALTER TABLE "night_before_pushes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "push_night_before" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "night_before_time" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "night_before_prp" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "night_before_pushes" ADD CONSTRAINT "night_before_pushes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "night_before_pushes_select_own" ON "night_before_pushes" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("night_before_pushes"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "night_before_pushes_insert_own" ON "night_before_pushes" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("night_before_pushes"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "night_before_pushes_update_own" ON "night_before_pushes" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("night_before_pushes"."user_id" = (select auth.uid())) WITH CHECK ("night_before_pushes"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "night_before_pushes_delete_own" ON "night_before_pushes" AS PERMISSIVE FOR DELETE TO "authenticated" USING ("night_before_pushes"."user_id" = (select auth.uid()));