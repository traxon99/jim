import type { AccessTokenScope } from "@jim/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

// Every MCP tool is classified here as a read or a write (issue #736), so a
// `read` personal access token can be held by a dashboard (ADR-022) without
// being able to change anything. A test fails if server.ts registers a tool
// that's in neither list; an unlisted tool is refused to read tokens anyway.

/** Tools that never write, so a `read` token may call them. */
export const READ_TOOLS = new Set([
  "list_workouts",
  "get_workout",
  "exercise_history",
  "get_prs",
  "get_body_measurements",
  "list_routines",
  "get_routine",
  "list_one_off_workouts",
  "dpr_status",
  "volume_report",
  "weekly_summary",
  // Training-insight reports (#860).
  "get_sets",
  "repeated_target_trends",
  "progress_decomposition",
  "training_context",
  "data_quality_flags",
  "search_exercises",
  "list_muscles",
  "list_warmup_templates",
  "list_programs",
  "list_scheduled_workouts",
  "list_gyms",
  "list_gym_cards",
  "search_places",
  "list_injuries",
  "list_sick_days",
  "list_exercise_preferences",
  "get_settings",
  "list_friend_activity",
  "list_comments",
  "get_strava_status",
  "get_garmin_status",
  "get_readiness",
  "list_garmin_activities",
  "get_workout_heart_rate",
  // Admin only (#811): listed for admins alone.
  "admin_overview",
  "admin_failures",
  "admin_performance",
  "admin_feedback",
  "admin_health",
  "admin_list_users",
  "admin_get_user",
  "admin_lifting_report",
  "admin_audit_log",
]);

/** Tools that create, change or delete something, `dry_run` or not. */
export const WRITE_TOOLS = new Set([
  "create_routine",
  "set_prp_focus",
  "set_prp_goal",
  "set_prp_rotation",
  "apply_prp_plateau_step",
  "set_prp_tier",
  "set_weight_step",
  "start_prp_phase",
  "end_prp_phase",
  "renew_prp_phase",
  "set_prp_volume_mode",
  "create_one_off_workout",
  "save_one_off_as_routine",
  "update_routine",
  "set_tempo",
  "schedule_workout",
  "log_past_workout",
  "upsert_exercise",
  "merge_exercises",
  "delete_routine",
  "create_warmup",
  "create_program",
  "update_program",
  "delete_program",
  "cancel_scheduled_workout",
  "delete_workout",
  "edit_workout",
  "log_body_measurement",
  "delete_body_measurement",
  "create_gym",
  "update_gym",
  "delete_gym",
  "delete_gym_card",
  "report_injury",
  "log_pain",
  "heal_injury",
  "set_injury_exercise_rule",
  "clear_injury_exercise_rule",
  "delete_injury",
  "mark_sick_day",
  "unmark_sick_day",
  "set_exercise_preference",
  "update_settings",
  "add_comment",
  "react_to_comment",
  "react_to_workout",
  "delete_comment",
  "post_workout_to_strava",
  "set_strava_auto_post",
  "update_garmin_settings",
  "set_garmin_activity_workout",
  "remove_garmin_activity",
  // Admin only (#811): listed for admins alone.
  "admin_update_user_settings",
  "admin_update_user_profile",
  "admin_set_role",
  "admin_set_sign_in",
  "admin_send_password_reset",
  "admin_request_app_update",
  "admin_request_local_reset",
]);

export const READ_ONLY_MESSAGE = "This token is read-only.";

function refuseReadOnly() {
  return { content: [{ type: "text" as const, text: READ_ONLY_MESSAGE }], isError: true };
}

/**
 * For a `read` token, swaps the handler of every tool that isn't in
 * `READ_TOOLS` for one that answers with the read-only error before any
 * database work, so `dry_run` previews are refused too. Call it before
 * registering tools.
 */
export function guardWriteTools(server: McpServer, scope: AccessTokenScope): void {
  if (scope !== "read") return;
  const register = server.registerTool.bind(server);
  server.registerTool = ((name: string, config: never, callback: never) =>
    register(
      name,
      config,
      READ_TOOLS.has(name) ? callback : (refuseReadOnly as never),
    )) as typeof server.registerTool;
}
