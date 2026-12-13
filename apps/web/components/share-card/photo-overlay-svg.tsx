import { CARD_FONT_FAMILY, INNER, PAD, Text, WIDTH } from "@/components/share-card/share-card-svg";
import type { RoundedRect } from "@/lib/share-card/compose";
import { CARD_INK } from "@/lib/share-card/palette";
import { charsThatFit, fitFontSize, truncate } from "@/lib/share-card/text-fit";
import {
  SHARE_CARD_DIMENSIONS,
  type ShareCardModel,
  type ShareCardSize,
  type ShareCardTile,
} from "@jim/core";

/**
 * What goes over a workout photo (issue #946). Swiped between on the photo:
 * `stats` (the default) and `lifts`. `sticker` is the same workout with no
 * background at all, to lay over a photo or video in another app.
 */
export const PHOTO_OVERLAYS = ["stats", "lifts"] as const;
export type PhotoOverlay = (typeof PHOTO_OVERLAYS)[number] | "sticker";

export const PHOTO_OVERLAY_LABELS: Record<PhotoOverlay, string> = {
  stats: "Stats",
  lifts: "Lifts",
  sticker: "Clear",
};

/** Lifts panel inset from the photo's edges. */
const PANEL_MARGIN = 48;
const PANEL_PAD = 52;
const PANEL_ROW = 92;
const SHADOW_ID = "photo-ink-shadow";

/**
 * The first lift with a record and its top set, for the gold pill: "Barbell
 * Bench Pr… 195 lb × 8". The name gives way so the set always shows.
 */
function recordLine(model: ShareCardModel, maxWidth: number, fontSize: number): string | null {
  const row = model.exercises.find((exercise) => exercise.pr);
  if (!row) return null;
  const room = charsThatFit(maxWidth, fontSize) - [...row.topSet].length - 1;
  return room < 4 ? row.topSet : `${truncate(row.name, room)} ${row.topSet}`;
}

/** "52 min · 10,608 lb · 12 sets": the tiles as one line, sets spelled out. */
function tilesLine(tiles: readonly ShareCardTile[]): string {
  return tiles
    .filter((tile) => tile.label !== "PRs")
    .map((tile) => (tile.label === "Sets" ? `${tile.value} sets` : tile.value))
    .join(" · ");
}

function Mark({ x, y, username }: { x: number; y: number; username: string | null }) {
  return (
    <g>
      <rect x={x} y={y - 40} width={52} height={52} rx={14} fill="#ffffff" />
      <Text x={x + 26} y={y} size={38} weight={800} fill="#09090b" anchor="middle">
        J
      </Text>
      <Text x={x + 72} y={y} size={36} weight={700} spacing={1}>
        Jim
      </Text>
      {username && (
        <Text x={WIDTH - x} y={y} size={34} weight={500} fill={CARD_INK.muted} anchor="end">
          {truncate(username, 24)}
        </Text>
      )}
    </g>
  );
}

function RecordPill({
  x,
  y,
  text,
  maxWidth,
}: { x: number; y: number; text: string; maxWidth: number }) {
  const size = 34;
  const label = truncate(text, charsThatFit(maxWidth - 64, size));
  const width = Math.min(maxWidth, [...label].length * size * 0.52 + 64);
  return (
    <g>
      <rect x={x} y={y} width={width} height={64} rx={32} fill={CARD_INK.record} />
      <Text x={x + 32} y={y + 44} size={size} weight={700} fill={CARD_INK.recordInk}>
        {label}
      </Text>
    </g>
  );
}

/** Stats: a dark fade up from the bottom, the workout's name and numbers on it. */
function StatsOverlay({ model, size }: { model: ShareCardModel; size: ShareCardSize }) {
  const { height } = SHARE_CARD_DIMENSIONS[size];
  const story = size === "story";
  const footerY = height - 84;
  const record = recordLine(model, INNER - 64, 34);
  const pillTop = footerY - 52 - 40 - 64;
  const statsBottom = record ? pillTop - 44 : footerY - 96;
  const labelY = statsBottom;
  const valueY = labelY - 46;

  // One value size for the row, the largest at which every value fits side by side.
  const gap = 44;
  const values = model.tiles.map((tile) => tile.value);
  const chars = values.reduce((sum, value) => sum + [...value].length, 0);
  const valueSize = Math.max(
    40,
    Math.min(story ? 76 : 64, (INNER - gap * Math.max(0, values.length - 1)) / (chars * 0.55)),
  );
  const widths = values.map((value) => Math.max([...value].length * valueSize * 0.55, 90));
  const spare = INNER - widths.reduce((sum, width) => sum + width, 0);
  const step = values.length > 1 ? Math.max(gap, spare / (values.length - 1)) : 0;
  let cursor = PAD;
  const xs = widths.map((width) => {
    const x = cursor;
    cursor += width + step;
    return x;
  });

  const titleSize = fitFontSize(model.title, INNER, story ? [128, 108, 88, 72] : [104, 88, 72, 60]);
  const titleY = valueY - valueSize - 56;
  const scrimTop = Math.max(0, titleY - titleSize - 260);

  return (
    <>
      <defs>
        <linearGradient id="photo-scrim" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#000000" stopOpacity="0" />
          <stop offset="0.45" stopColor="#000000" stopOpacity="0.32" />
          <stop offset="1" stopColor="#000000" stopOpacity="0.74" />
        </linearGradient>
      </defs>
      <rect y={scrimTop} width={WIDTH} height={height - scrimTop} fill="url(#photo-scrim)" />
      <g filter={`url(#${SHADOW_ID})`}>
        <Text
          x={PAD}
          y={titleY - titleSize - 24}
          size={32}
          weight={600}
          fill={CARD_INK.muted}
          spacing={5}
        >
          {model.subtitles[0]?.toUpperCase()}
        </Text>
        <Text x={PAD} y={titleY} size={titleSize} weight={800}>
          {truncate(model.title, charsThatFit(INNER, titleSize) + 2)}
        </Text>
        {model.tiles.map((tile, index) => (
          <g key={tile.label}>
            <Text
              x={xs[index] ?? PAD}
              y={valueY}
              size={valueSize}
              weight={700}
              fill={tile.label === "PRs" ? CARD_INK.record : CARD_INK.text}
            >
              {tile.value}
            </Text>
            <Text x={xs[index] ?? PAD} y={labelY} size={30} weight={500} fill={CARD_INK.muted}>
              {tile.label}
            </Text>
          </g>
        ))}
      </g>
      {record && <RecordPill x={PAD} y={pillTop} text={record} maxWidth={INNER} />}
      <Mark x={PAD} y={footerY} username={model.username} />
    </>
  );
}

/** The Lifts panel's place on the image: anchored to the bottom, as tall as its rows. */
export function liftsPanelRect(model: ShareCardModel, size: ShareCardSize): RoundedRect {
  const { height } = SHARE_CARD_DIMENSIONS[size];
  const rows = model.exercises.length + (model.moreExercises > 0 ? 1 : 0);
  // Header (title + line), the rows, then the footer mark.
  const wanted = PANEL_PAD + 72 + 58 + 28 + rows * PANEL_ROW + 40 + 52 + PANEL_PAD;
  const panelHeight = Math.min(wanted, height - PANEL_MARGIN * 2);
  return {
    x: PANEL_MARGIN,
    y: height - PANEL_MARGIN - panelHeight,
    width: WIDTH - PANEL_MARGIN * 2,
    height: panelHeight,
    radius: 56,
  };
}

/** Lifts: a frosted panel with each lift's top set. The frost itself is drawn on the canvas. */
function LiftsOverlay({ model, size }: { model: ShareCardModel; size: ShareCardSize }) {
  const panel = liftsPanelRect(model, size);
  const left = panel.x + PANEL_PAD;
  const right = panel.x + panel.width - PANEL_PAD;
  const inner = right - left;
  const titleY = panel.y + PANEL_PAD + 60;
  const lineY = titleY + 58;
  const listTop = lineY + 28;
  const footerY = panel.y + panel.height - PANEL_PAD;
  const room = footerY - 52 - 24 - listTop;
  const slots = model.exercises.length + (model.moreExercises > 0 ? 1 : 0);
  const rowHeight = Math.min(PANEL_ROW, slots > 0 ? room / slots : PANEL_ROW);
  const nameSize = 38;
  const date = model.subtitles[0] ?? "";
  const titleSize = fitFontSize(model.title, inner - 260, [72, 60, 50]);

  return (
    <>
      <rect
        x={panel.x}
        y={panel.y}
        width={panel.width}
        height={panel.height}
        rx={panel.radius}
        fill="#141416"
        fillOpacity={0.42}
        stroke="#ffffff"
        strokeOpacity={0.16}
        strokeWidth={2}
      />
      <Text x={left} y={titleY} size={titleSize} weight={800}>
        {truncate(model.title, charsThatFit(inner - 260, titleSize) + 1)}
      </Text>
      <Text x={right} y={titleY} size={32} weight={500} fill={CARD_INK.muted} anchor="end">
        {date}
      </Text>
      <Text x={left} y={lineY} size={34} weight={500} fill={CARD_INK.muted}>
        {truncate(tilesLine(model.tiles), charsThatFit(inner, 34))}
      </Text>
      {model.exercises.map((row, index) => {
        const top = listTop + index * rowHeight;
        const baseline = top + rowHeight * 0.66;
        const setWidth = Math.min(380, [...row.topSet].length * nameSize * 0.55 + 12);
        const pillWidth = row.pr ? 80 : 0;
        const nameRoom = inner - setWidth - pillWidth - 24;
        const name = truncate(row.name, charsThatFit(nameRoom, nameSize));
        const nameEnd = left + Math.min(nameRoom, [...name].length * nameSize * 0.52);
        return (
          <g key={`${row.name}-${index}`}>
            <line x1={left} x2={right} y1={top} y2={top} stroke={CARD_INK.rule} strokeWidth={2} />
            <Text x={left} y={baseline} size={nameSize} weight={500}>
              {name}
            </Text>
            {row.pr && (
              <g>
                <rect
                  x={nameEnd + 14}
                  y={baseline - 32}
                  width={66}
                  height={40}
                  rx={10}
                  fill={CARD_INK.record}
                />
                <Text
                  x={nameEnd + 47}
                  y={baseline - 3}
                  size={24}
                  weight={800}
                  fill={CARD_INK.recordInk}
                  anchor="middle"
                >
                  PR
                </Text>
              </g>
            )}
            <Text x={right} y={baseline} size={nameSize} weight={700} anchor="end">
              {truncate(row.topSet, charsThatFit(setWidth, nameSize))}
            </Text>
          </g>
        );
      })}
      {model.moreExercises > 0 && (
        <Text
          x={left}
          y={listTop + model.exercises.length * rowHeight + rowHeight * 0.66}
          size={nameSize - 4}
          weight={500}
          fill={CARD_INK.muted}
        >
          {`+${model.moreExercises} more`}
        </Text>
      )}
      <Mark x={left} y={footerY} username={null} />
      {model.username && (
        <Text x={right} y={footerY} size={34} weight={500} fill={CARD_INK.muted} anchor="end">
          {truncate(model.username, 24)}
        </Text>
      )}
    </>
  );
}

/** Clear: the numbers stacked in the middle, nothing behind them. */
function StickerOverlay({ model, size }: { model: ShareCardModel; size: ShareCardSize }) {
  const { height } = SHARE_CARD_DIMENSIONS[size];
  const story = size === "story";
  const center = WIDTH / 2;
  const record = recordLine(model, INNER, story ? 76 : 60);
  const tiles = model.tiles.filter((tile) => tile.label !== "PRs");
  const step = story ? 150 : 112;
  const valueSize = story ? 96 : 72;
  const titleSize = fitFontSize(model.title, INNER, story ? [128, 104, 84] : [96, 80, 66]);
  const blockHeight = 80 + titleSize + 70 + tiles.length * step + (record ? step : 0) + 60;
  let y = Math.max(PAD, (height - blockHeight) / 2) + 40;
  const kickerY = y;
  y += titleSize + 30;
  const titleY = y;
  y += 70;
  const rows = tiles.map((tile) => {
    const value = y + valueSize * 0.8;
    y += step;
    return { tile, value };
  });
  const recordY = record ? y + valueSize * 0.7 : 0;
  if (record) y += step;
  const recordText = record ? truncate(record, charsThatFit(INNER, story ? 76 : 60)) : null;

  return (
    <g filter={`url(#${SHADOW_ID})`}>
      <Text
        x={center}
        y={kickerY}
        size={32}
        weight={600}
        fill={CARD_INK.muted}
        spacing={5}
        anchor="middle"
      >
        {model.subtitles[0]?.toUpperCase()}
      </Text>
      <Text x={center} y={titleY} size={titleSize} weight={800} anchor="middle">
        {truncate(model.title, charsThatFit(INNER, titleSize) + 2)}
      </Text>
      {rows.map(({ tile, value }) => (
        <g key={tile.label}>
          <Text x={center} y={value} size={valueSize} weight={700} anchor="middle">
            {tile.value}
          </Text>
          <Text
            x={center}
            y={value + 46}
            size={30}
            weight={600}
            fill={CARD_INK.muted}
            spacing={4}
            anchor="middle"
          >
            {tile.label.toUpperCase()}
          </Text>
        </g>
      ))}
      {recordText && (
        <g>
          <Text
            x={center}
            y={recordY}
            size={story ? 76 : 60}
            weight={800}
            fill={CARD_INK.record}
            anchor="middle"
          >
            {recordText}
          </Text>
          <Text
            x={center}
            y={recordY + 46}
            size={30}
            weight={600}
            fill={CARD_INK.muted}
            spacing={4}
            anchor="middle"
          >
            PR
          </Text>
        </g>
      )}
      <g>
        <rect x={center - 62} y={y - 10} width={52} height={52} rx={14} fill="#ffffff" />
        <Text x={center - 36} y={y + 30} size={38} weight={800} fill="#09090b" anchor="middle">
          J
        </Text>
        <Text x={center + 6} y={y + 30} size={36} weight={700} spacing={1}>
          Jim
        </Text>
      </g>
    </g>
  );
}

/**
 * The overlay for a workout photo, as SVG with nothing behind it (issue #946):
 * fixed white ink like the share card, with a soft shadow so it reads on a
 * light photo. Pure SVG, no `foreignObject`, so the canvas stays readable.
 */
export function PhotoOverlaySvg({
  model,
  size,
  overlay,
  fontCss = "",
}: {
  model: ShareCardModel;
  size: ShareCardSize;
  overlay: PhotoOverlay;
  fontCss?: string;
}) {
  const { width, height } = SHARE_CARD_DIMENSIONS[size];
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      fontFamily={CARD_FONT_FAMILY}
      role="img"
      aria-label={`${model.title} photo overlay`}
    >
      {fontCss && <style>{fontCss}</style>}
      <defs>
        <filter id={SHADOW_ID} x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="0" dy="3" stdDeviation="10" floodColor="#000000" floodOpacity="0.35" />
        </filter>
      </defs>
      {overlay === "stats" && <StatsOverlay model={model} size={size} />}
      {overlay === "lifts" && <LiftsOverlay model={model} size={size} />}
      {overlay === "sticker" && <StickerOverlay model={model} size={size} />}
    </svg>
  );
}
