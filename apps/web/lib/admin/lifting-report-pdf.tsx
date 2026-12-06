import type { LiftingReport, LiftingReportLift, PrKind } from "@jim/core";
import type { LiftingReportAccount } from "@jim/db/admin";
import {
  Document,
  Page,
  Polyline,
  Rect,
  StyleSheet,
  Svg,
  Text,
  View,
  renderToBuffer,
} from "@react-pdf/renderer";

/**
 * The lifting report as a PDF (issue #934), rendered on the server for the
 * admin's Download PDF. Built-in Helvetica only, so no font is fetched and
 * every glyph used here is in its WinAnsi set (no arrows or minus signs).
 */

const INK = "#18181b";
const MUTED = "#71717a";
const LINE = "#e4e4e7";
const FILL = "#f4f4f5";
const ACCENT = "#16a34a";
const BAR = "#3f3f46";
const DOWN = "#ea580c";

const styles = StyleSheet.create({
  page: {
    paddingTop: 40,
    paddingHorizontal: 40,
    paddingBottom: 56,
    fontFamily: "Helvetica",
    fontSize: 9,
    color: INK,
  },
  brand: { fontSize: 9, fontFamily: "Helvetica-Bold", color: MUTED, letterSpacing: 1 },
  title: { fontSize: 22, lineHeight: 1.2, fontFamily: "Helvetica-Bold", marginTop: 6 },
  subtitle: { fontSize: 10, lineHeight: 1.3, color: MUTED, marginTop: 4 },
  section: { marginTop: 20 },
  heading: { fontSize: 11, fontFamily: "Helvetica-Bold", marginBottom: 8 },
  stats: { flexDirection: "row", flexWrap: "wrap", marginTop: 16, gap: 8 },
  stat: { width: "23.8%", backgroundColor: FILL, borderRadius: 8, padding: 10 },
  statValue: { fontSize: 16, lineHeight: 1.2, fontFamily: "Helvetica-Bold" },
  statLabel: { fontSize: 8, color: MUTED, marginTop: 3 },
  row: { flexDirection: "row", alignItems: "center" },
  tableHead: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: LINE,
    paddingBottom: 4,
    color: MUTED,
    fontSize: 8,
  },
  tableRow: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 0.5,
    borderBottomColor: LINE,
    paddingVertical: 5,
  },
  muted: { color: MUTED },
  bold: { fontFamily: "Helvetica-Bold" },
  empty: { color: MUTED, paddingVertical: 6 },
  footer: {
    position: "absolute",
    bottom: 24,
    left: 40,
    right: 40,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7,
    color: MUTED,
  },
});

const PR_LABELS: Record<PrKind, string> = {
  "1rm": "Estimated 1RM",
  weight: "Heaviest weight",
  volume: "Best set volume",
  reps_at_weight: "Most reps",
};

function formatDay(day: string, withYear = true): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
  });
}

function formatNumber(value: number, places = 0): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: places });
}

function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours > 0 ? `${hours}h ${rest}m` : `${rest}m`;
}

function titleCase(text: string): string {
  return text.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function signed(value: number, unit: string): string {
  if (value === 0) return `0 ${unit}`;
  return `${value > 0 ? "+" : "-"}${formatNumber(Math.abs(value), 1)} ${unit}`;
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const CHART_WIDTH = 515;
const CHART_HEIGHT = 70;

/** Workouts per week as bars, with the weekly goal as a line. */
function WeeklyChart({ report }: { report: LiftingReport }) {
  const max = Math.max(report.weeklyWorkoutGoal, ...report.byWeek.map((week) => week.workouts), 1);
  const slot = CHART_WIDTH / report.byWeek.length;
  const barWidth = Math.max(2, Math.min(28, slot * 0.6));
  const goalY = CHART_HEIGHT - (report.weeklyWorkoutGoal / max) * CHART_HEIGHT;
  const labelEvery = Math.ceil(report.byWeek.length / 8);
  return (
    <View>
      <Svg width={CHART_WIDTH} height={CHART_HEIGHT}>
        {report.byWeek.map((week, index) => {
          const height = (week.workouts / max) * CHART_HEIGHT;
          return (
            <Rect
              key={week.weekStart}
              x={index * slot + (slot - barWidth) / 2}
              y={CHART_HEIGHT - height}
              width={barWidth}
              height={Math.max(height, week.workouts > 0 ? 1 : 0)}
              rx={2}
              fill={week.workouts >= report.weeklyWorkoutGoal ? ACCENT : BAR}
            />
          );
        })}
        <Rect x={0} y={goalY} width={CHART_WIDTH} height={0.75} fill={MUTED} />
      </Svg>
      <View style={[styles.row, { marginTop: 3 }]}>
        {report.byWeek.map((week, index) => (
          <Text
            key={week.weekStart}
            style={{ width: slot, fontSize: 6.5, color: MUTED, textAlign: "center" }}
          >
            {index % labelEvery === 0 ? formatDay(week.weekStart, false) : ""}
          </Text>
        ))}
      </View>
    </View>
  );
}

function Sparkline({ lift }: { lift: LiftingReportLift }) {
  const width = 70;
  const height = 18;
  const values = lift.series.map((point) => point.e1rm);
  if (values.length < 2) return <View style={{ width, height }} />;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * (width - 2) + 1;
      const y = height - 1 - ((value - min) / span) * (height - 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <Svg width={width} height={height}>
      <Polyline
        points={points}
        stroke={lift.change >= 0 ? ACCENT : DOWN}
        strokeWidth={1.25}
        fill="none"
      />
    </Svg>
  );
}

function ReportDocument({
  account,
  report,
  generatedOn,
}: {
  account: LiftingReportAccount;
  report: LiftingReport;
  generatedOn: string;
}) {
  const unit = report.units;
  const name = account.displayName || account.username || account.email;
  const maxMuscle = Math.max(...report.muscles.map((muscle) => muscle.setsPerWeek), 1);
  const s = report.summary;
  return (
    <Document title={`Lifting report: ${name}`} author="Jim" creator="Jim">
      <Page size="LETTER" style={styles.page}>
        <Text style={styles.brand}>JIM</Text>
        <Text style={styles.title}>Lifting report</Text>
        <Text style={styles.subtitle}>
          {name}
          {account.username && account.displayName ? ` (@${account.username})` : ""} ·{" "}
          {formatDay(report.from)} – {formatDay(report.to)}
        </Text>

        <View style={styles.stats}>
          <Stat value={formatNumber(s.workouts)} label="Workouts" />
          <Stat value={formatNumber(s.workoutsPerWeek, 1)} label="Workouts per week" />
          <Stat
            value={`${s.weeksOnGoal} of ${report.weeks}`}
            label={`Weeks at ${report.weeklyWorkoutGoal}+ workouts`}
          />
          <Stat value={formatMinutes(s.trainingMinutes)} label="Training time" />
          <Stat value={formatNumber(s.workingSets)} label="Working sets" />
          <Stat value={`${formatNumber(s.volume)} ${unit}`} label="Volume lifted" />
          <Stat
            value={
              s.workouts > 0 ? formatMinutes(Math.round(s.trainingMinutes / s.workouts)) : "0m"
            }
            label="Average workout"
          />
          <Stat value={formatNumber(s.prs)} label="PRs" />
        </View>

        <View style={styles.section} wrap={false}>
          <Text style={styles.heading}>Workouts per week</Text>
          <WeeklyChart report={report} />
        </View>

        <View style={styles.section} wrap={false}>
          <Text style={styles.heading}>Sets per week by muscle</Text>
          {report.muscles.length === 0 ? (
            <Text style={styles.empty}>No working sets in this range.</Text>
          ) : (
            report.muscles.slice(0, 12).map((muscle) => (
              <View key={muscle.muscle} style={[styles.row, { marginBottom: 3 }]}>
                <Text style={{ width: 90 }}>{titleCase(muscle.muscle)}</Text>
                <View style={{ flex: 1, height: 8, backgroundColor: FILL, borderRadius: 4 }}>
                  <View
                    style={{
                      width: `${(muscle.setsPerWeek / maxMuscle) * 100}%`,
                      height: 8,
                      backgroundColor: BAR,
                      borderRadius: 4,
                    }}
                  />
                </View>
                <Text style={{ width: 40, textAlign: "right" }}>
                  {formatNumber(muscle.setsPerWeek, 1)}
                </Text>
              </View>
            ))
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.heading}>Top lifts</Text>
          {report.topLifts.length === 0 ? (
            <Text style={styles.empty}>No loaded lifts in this range.</Text>
          ) : (
            <>
              <View style={styles.tableHead}>
                <Text style={{ flex: 1 }}>Lift</Text>
                <Text style={{ width: 70 }}>Best set</Text>
                <Text style={{ width: 62, textAlign: "right" }}>e1RM start</Text>
                <Text style={{ width: 62, textAlign: "right" }}>e1RM end</Text>
                <Text style={{ width: 62, textAlign: "right" }}>Change</Text>
                {report.showRpe && <Text style={{ width: 36, textAlign: "right" }}>RPE</Text>}
                <Text style={{ width: 80, textAlign: "right" }}>Trend</Text>
              </View>
              {report.topLifts.map((lift) => (
                <View key={lift.exerciseId} style={styles.tableRow} wrap={false}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.bold}>{lift.name}</Text>
                    <Text style={[styles.muted, { fontSize: 7.5 }]}>
                      {lift.sets} sets · {lift.workouts} workouts
                    </Text>
                  </View>
                  <Text style={{ width: 70 }}>
                    {formatNumber(lift.best.weight, 1)} × {lift.best.reps}
                  </Text>
                  <Text style={{ width: 62, textAlign: "right" }}>
                    {formatNumber(lift.firstE1rm, 1)}
                  </Text>
                  <Text style={{ width: 62, textAlign: "right" }}>
                    {formatNumber(lift.lastE1rm, 1)}
                  </Text>
                  <Text
                    style={{
                      width: 62,
                      textAlign: "right",
                      color: lift.change > 0 ? ACCENT : lift.change < 0 ? DOWN : MUTED,
                    }}
                  >
                    {signed(lift.change, unit)}
                  </Text>
                  {report.showRpe && (
                    <Text style={{ width: 36, textAlign: "right" }}>
                      {lift.averageRpe == null ? "" : formatNumber(lift.averageRpe, 1)}
                    </Text>
                  )}
                  <View style={{ width: 80, alignItems: "flex-end" }}>
                    <Sparkline lift={lift} />
                  </View>
                </View>
              ))}
            </>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.heading}>Personal records</Text>
          {report.prs.length === 0 ? (
            <Text style={styles.empty}>No new PRs in this range.</Text>
          ) : (
            report.prs.map((pr) => (
              <View
                key={`${pr.exerciseName}-${pr.kind}-${pr.date}`}
                style={styles.tableRow}
                wrap={false}
              >
                <Text style={[styles.bold, { flex: 1 }]}>{pr.exerciseName}</Text>
                <Text style={[styles.muted, { width: 110 }]}>{PR_LABELS[pr.kind]}</Text>
                <Text style={{ width: 80, textAlign: "right" }}>
                  {pr.kind === "reps_at_weight"
                    ? `${formatNumber(pr.value)} reps`
                    : `${formatNumber(pr.value, 1)} ${unit}`}
                </Text>
                <Text style={[styles.muted, { width: 80, textAlign: "right" }]}>
                  {formatDay(pr.date)}
                </Text>
              </View>
            ))
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.heading}>Recent workouts</Text>
          {report.recentWorkouts.length === 0 ? (
            <Text style={styles.empty}>No finished workouts in this range.</Text>
          ) : (
            <>
              <View style={styles.tableHead}>
                <Text style={{ width: 80 }}>Date</Text>
                <Text style={{ flex: 1 }}>Workout</Text>
                <Text style={{ width: 60, textAlign: "right" }}>Time</Text>
                <Text style={{ width: 50, textAlign: "right" }}>Sets</Text>
                <Text style={{ width: 80, textAlign: "right" }}>Volume</Text>
              </View>
              {report.recentWorkouts.map((workout, index) => (
                <View key={`${workout.date}-${index}`} style={styles.tableRow} wrap={false}>
                  <Text style={[styles.muted, { width: 80 }]}>{formatDay(workout.date)}</Text>
                  <Text style={{ flex: 1 }}>{workout.name}</Text>
                  <Text style={{ width: 60, textAlign: "right" }}>
                    {workout.minutes == null ? "" : formatMinutes(workout.minutes)}
                  </Text>
                  <Text style={{ width: 50, textAlign: "right" }}>{workout.sets}</Text>
                  <Text style={{ width: 80, textAlign: "right" }}>
                    {formatNumber(workout.volume)} {unit}
                  </Text>
                </View>
              ))}
            </>
          )}
        </View>

        <View style={styles.footer} fixed>
          <Text>Generated {formatDay(generatedOn)}</Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

export async function renderLiftingReportPdf(
  account: LiftingReportAccount,
  report: LiftingReport,
  generatedOn: string,
): Promise<Buffer> {
  return renderToBuffer(
    <ReportDocument account={account} report={report} generatedOn={generatedOn} />,
  );
}

/** e.g. jim-lifting-report-alex-2026-09-06-to-2026-12-04.pdf */
export function liftingReportFileName(account: LiftingReportAccount, report: LiftingReport) {
  const who = (account.username || account.email.split("@")[0] || "user")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `jim-lifting-report-${who || "user"}-${report.from}-to-${report.to}.pdf`;
}
