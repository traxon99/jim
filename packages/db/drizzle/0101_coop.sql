CREATE TABLE "coop_cheers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coop_id" uuid NOT NULL,
	"from_id" uuid NOT NULL,
	"to_id" uuid NOT NULL,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "coop_cheers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "coop_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"host_id" uuid NOT NULL,
	"name" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coop_groups_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "coop_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "coop_members" (
	"coop_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" uuid,
	"state" jsonb,
	"state_at" timestamp with time zone,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	CONSTRAINT "coop_members_coop_id_user_id_pk" PRIMARY KEY("coop_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "coop_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "coop_cheers" ADD CONSTRAINT "coop_cheers_coop_id_coop_groups_id_fk" FOREIGN KEY ("coop_id") REFERENCES "public"."coop_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coop_cheers" ADD CONSTRAINT "coop_cheers_from_id_users_id_fk" FOREIGN KEY ("from_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coop_cheers" ADD CONSTRAINT "coop_cheers_to_id_users_id_fk" FOREIGN KEY ("to_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coop_groups" ADD CONSTRAINT "coop_groups_host_id_users_id_fk" FOREIGN KEY ("host_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coop_members" ADD CONSTRAINT "coop_members_coop_id_coop_groups_id_fk" FOREIGN KEY ("coop_id") REFERENCES "public"."coop_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coop_members" ADD CONSTRAINT "coop_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coop_cheers_to" ON "coop_cheers" USING btree ("coop_id","to_id","created_at");--> statement-breakpoint
CREATE INDEX "coop_groups_host" ON "coop_groups" USING btree ("host_id","created_at");--> statement-breakpoint
CREATE INDEX "coop_members_user" ON "coop_members" USING btree ("user_id");--> statement-breakpoint
CREATE POLICY "coop_groups_select_own" ON "coop_groups" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("coop_groups"."host_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "coop_groups_insert_own" ON "coop_groups" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("coop_groups"."host_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "coop_members_select_own" ON "coop_members" AS PERMISSIVE FOR SELECT TO "authenticated" USING ("coop_members"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "coop_members_insert_own" ON "coop_members" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK ("coop_members"."user_id" = (select auth.uid()));--> statement-breakpoint
CREATE POLICY "coop_members_update_own" ON "coop_members" AS PERMISSIVE FOR UPDATE TO "authenticated" USING ("coop_members"."user_id" = (select auth.uid())) WITH CHECK ("coop_members"."user_id" = (select auth.uid()));--> statement-breakpoint
-- Co-op live workouts (issue #976). Hand-authored below like 0036/0067: the
-- link (`code`) opens a group for anyone signed in, but only a member sees the
-- other members' workout summaries and the cheers sent to them. A group is
-- open for 24 hours after it's made.
CREATE FUNCTION public.get_coop(p_code text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH g AS (
    SELECT *
    FROM coop_groups
    WHERE code = p_code
      AND created_at > now() - interval '24 hours'
      AND auth.uid() IS NOT NULL
  ),
  me AS (
    SELECT EXISTS (
      SELECT 1 FROM coop_members m JOIN g ON g.id = m.coop_id
      WHERE m.user_id = auth.uid() AND m.left_at IS NULL
    ) AS is_member
  )
  SELECT jsonb_build_object(
    'id', g.id,
    'code', g.code,
    'name', g.name,
    'snapshot', g.snapshot,
    'createdAt', g.created_at,
    'hostId', g.host_id,
    'isMember', me.is_member,
    'members', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'userId', u.id,
        'username', u.username,
        'avatar', u.avatar,
        'isHost', u.id = g.host_id,
        'isMe', u.id = auth.uid(),
        'joinedAt', m.joined_at,
        'left', m.left_at IS NOT NULL,
        'state', CASE WHEN me.is_member AND m.left_at IS NULL THEN m.state END,
        'stateAt', CASE WHEN me.is_member AND m.left_at IS NULL THEN m.state_at END
      ) ORDER BY m.joined_at)
      FROM coop_members m
      JOIN users u ON u.id = m.user_id
      WHERE m.coop_id = g.id
    ), '[]'::jsonb),
    'cheers', CASE WHEN me.is_member THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', c.id,
        'fromId', c.from_id,
        'emoji', c.emoji,
        'at', c.created_at
      ) ORDER BY c.created_at)
      FROM coop_cheers c
      WHERE c.coop_id = g.id
        AND c.to_id = auth.uid()
        AND c.created_at > now() - interval '3 minutes'
    ), '[]'::jsonb) ELSE '[]'::jsonb END
  )
  FROM g, me
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.get_coop(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.get_coop(text) TO authenticated;
--> statement-breakpoint
-- Joins (or rejoins) an open group; null when the code is unknown or expired.
CREATE FUNCTION public.join_coop(p_code text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT id INTO v_id
  FROM coop_groups
  WHERE code = p_code AND created_at > now() - interval '24 hours';
  IF v_id IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO coop_members (coop_id, user_id)
  VALUES (v_id, auth.uid())
  ON CONFLICT (coop_id, user_id) DO UPDATE SET left_at = NULL;
  RETURN v_id;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.join_coop(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.join_coop(text) TO authenticated;
--> statement-breakpoint
-- A cheer from one member to another of the same open group. false: not
-- both in it; NULL: dropped, one went to them under 2 seconds ago.
CREATE FUNCTION public.send_coop_cheer(p_code text, p_to uuid, p_emoji text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_to = auth.uid() THEN
    RETURN false;
  END IF;
  SELECT g.id INTO v_id
  FROM coop_groups g
  WHERE g.code = p_code
    AND g.created_at > now() - interval '24 hours'
    AND EXISTS (
      SELECT 1 FROM coop_members m
      WHERE m.coop_id = g.id AND m.user_id = auth.uid() AND m.left_at IS NULL
    )
    AND EXISTS (
      SELECT 1 FROM coop_members m
      WHERE m.coop_id = g.id AND m.user_id = p_to AND m.left_at IS NULL
    );
  IF v_id IS NULL THEN
    RETURN false;
  END IF;
  -- One cheer per sender and friend every 2 seconds, so a script can't
  -- flood a friend's phone with capsules.
  IF EXISTS (
    SELECT 1 FROM coop_cheers c
    WHERE c.coop_id = v_id AND c.from_id = auth.uid() AND c.to_id = p_to
      AND c.created_at > now() - interval '2 seconds'
  ) THEN
    RETURN NULL;
  END IF;
  INSERT INTO coop_cheers (coop_id, from_id, to_id, emoji)
  VALUES (v_id, auth.uid(), p_to, p_emoji);
  RETURN true;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.send_coop_cheer(text, uuid, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.send_coop_cheer(text, uuid, text) TO authenticated;
