-- Garmin data never reaches another user (ADR-030, issue #968). The function is
-- 0080's with one more condition: a friend's relative strength skips weigh-ins
-- that Garmin sent. The caller still sees their own ratio from any weigh-in.
-- Replacing it keeps 0080's grants.
CREATE OR REPLACE FUNCTION public.friend_lift_leaderboard(p_slug text, p_machine jsonb DEFAULT NULL)
RETURNS TABLE (
  user_id uuid,
  username text,
  avatar text,
  is_me boolean,
  units text,
  best_e1rm numeric,
  best_e1rm_at timestamptz,
  best_weight numeric,
  best_weight_reps integer,
  best_weight_at timestamptz,
  relative_strength numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH participants AS (
    SELECT u.id, u.username, u.avatar, u.units, u.share_relative_strength,
           (u.id = auth.uid()) AS is_me
    FROM users u
    WHERE u.id = auth.uid()
      OR (
        u.share_leaderboards
        AND u.share_workouts
        AND EXISTS (
          SELECT 1
          FROM friendships f
          WHERE f.status = 'accepted'
            AND auth.uid() IN (f.requester_id, f.addressee_id)
            AND u.id IN (f.requester_id, f.addressee_id)
        )
      )
  ),
  cand AS (
    SELECT pr.user_id, pr.kind::text AS kind, pr.value, pr.set_id, pr.achieved_at
    FROM participants p
    JOIN personal_records pr
      ON pr.user_id = p.id
     AND pr.deleted_at IS NULL
     AND pr.kind IN ('1rm', 'weight')
    JOIN exercises e ON e.id = pr.exercise_id
    LEFT JOIN gyms g ON g.id = e.gym_id AND g.deleted_at IS NULL
    WHERE e.slug = p_slug
      AND e.category = 'strength'
      AND e.tracking_type = 'weight_reps'
      AND NOT EXISTS (
        SELECT 1
        FROM sets s
        JOIN session_exercises se ON se.id = s.session_exercise_id
        JOIN sessions ss ON ss.id = se.session_id
        WHERE s.id = pr.set_id
          AND (se.deleted_at IS NOT NULL OR ss.deleted_at IS NOT NULL)
      )
      AND CASE
        WHEN p_machine IS NULL THEN
          nullif(btrim(e.machine_brand), '') IS NULL
          AND nullif(btrim(e.machine_model), '') IS NULL
        ELSE
          nullif(lower(btrim(e.machine_brand)), '') = nullif(lower(btrim(p_machine ->> 'brand')), '')
          AND nullif(lower(btrim(e.machine_model)), '') = nullif(lower(btrim(p_machine ->> 'model')), '')
          AND g.latitude IS NOT NULL
          AND g.longitude IS NOT NULL
          AND 6371000 * 2 * asin(sqrt(least(1,
                power(sin(radians(g.latitude - (p_machine ->> 'latitude')::double precision) / 2), 2)
                + cos(radians((p_machine ->> 'latitude')::double precision))
                  * cos(radians(g.latitude))
                  * power(sin(radians(g.longitude - (p_machine ->> 'longitude')::double precision) / 2), 2)
              ))) <= 150
      END
  ),
  best_e1rm AS (
    SELECT DISTINCT ON (c.user_id) c.user_id, c.value, c.achieved_at
    FROM cand c
    WHERE c.kind = '1rm'
    ORDER BY c.user_id, c.value DESC, c.achieved_at ASC
  ),
  best_weight AS (
    SELECT DISTINCT ON (c.user_id) c.user_id, c.value, s.reps, c.achieved_at
    FROM cand c
    LEFT JOIN sets s ON s.id = c.set_id
    WHERE c.kind = 'weight'
    ORDER BY c.user_id, c.value DESC, c.achieved_at ASC
  )
  SELECT
    p.id,
    p.username,
    p.avatar,
    p.is_me,
    p.units::text,
    e1.value,
    e1.achieved_at,
    w.value,
    w.reps,
    w.achieved_at,
    CASE WHEN e1.value IS NOT NULL AND (p.is_me OR p.share_relative_strength) THEN (
      SELECT round(
        (e1.value / CASE p.units WHEN 'lb' THEN 2.20462262 ELSE 1 END)
        / (bw.value / CASE bw.unit WHEN 'lb' THEN 2.20462262 ELSE 1 END),
        2
      )
      FROM body_measurements bw
      WHERE bw.user_id = p.id
        AND bw.kind = 'bodyweight'
        AND bw.deleted_at IS NULL
        AND (p.is_me OR bw.device_id <> 'garmin')
        AND bw.unit IN ('lb', 'kg')
        AND bw.value > 0
        AND bw.measured_at <= e1.achieved_at
      ORDER BY bw.measured_at DESC
      LIMIT 1
    ) END
  FROM participants p
  LEFT JOIN best_e1rm e1 ON e1.user_id = p.id
  LEFT JOIN best_weight w ON w.user_id = p.id
  WHERE e1.user_id IS NOT NULL OR w.user_id IS NOT NULL
  ORDER BY p.is_me DESC, p.username
$$;
