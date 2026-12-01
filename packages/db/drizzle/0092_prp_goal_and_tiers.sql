CREATE TYPE "public"."dpr_goal" AS ENUM('strength', 'size', 'both');--> statement-breakpoint
ALTER TABLE "programs" ADD COLUMN "dpr_goal" "dpr_goal" DEFAULT 'both' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "dpr_tier_overrides" jsonb DEFAULT '{}'::jsonb NOT NULL;