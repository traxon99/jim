/** A point in SVG user space. */
export type XY = readonly [number, number];

const f = (value: number) => value.toFixed(1);

/**
 * SVG path through points as a monotone cubic curve, the same math as d3's
 * curveMonotoneX (#1034). It passes through every point and never
 * overshoots: it's flat at every turn, so the highest point drawn is a value
 * that was really logged. Points go in x order (reversed is fine, for the far
 * side of a band). `move` starts with M; false continues the path with L.
 */
export function smoothPath(points: readonly XY[], move = true): string {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const n = xs.length;
  if (n === 0) return "";
  const at = (i: number) => `${f(xs[i] ?? 0)},${f(ys[i] ?? 0)}`;
  let d = `${move ? "M" : "L"}${at(0)}`;
  if (n === 1) return d;
  if (n === 2) return `${d} L${at(1)}`;

  const slopes = xs.slice(1).map((x, i) => {
    const dx = x - (xs[i] ?? 0);
    return dx === 0 ? 0 : ((ys[i + 1] ?? 0) - (ys[i] ?? 0)) / dx;
  });
  // Inner tangents: the slopes' weighted average, clamped so the curve stays
  // between its neighbours, and zero where the line turns.
  const tangents = xs.map((x, i) => {
    if (i === 0) return slopes[0] ?? 0;
    if (i === n - 1) return slopes[n - 2] ?? 0;
    const a = slopes[i - 1] ?? 0;
    const b = slopes[i] ?? 0;
    const h0 = x - (xs[i - 1] ?? 0);
    const h1 = (xs[i + 1] ?? 0) - x;
    const p = (a * h1 + b * h0) / (h0 + h1 || 1);
    return (Math.sign(a) + Math.sign(b)) * Math.min(Math.abs(a), Math.abs(b), 0.5 * Math.abs(p));
  });

  for (let i = 0; i < n - 1; i++) {
    const xa = xs[i] ?? 0;
    const ya = ys[i] ?? 0;
    const xb = xs[i + 1] ?? 0;
    const yb = ys[i + 1] ?? 0;
    const h = (xb - xa) / 3;
    const c1 = `${f(xa + h)},${f(ya + (tangents[i] ?? 0) * h)}`;
    const c2 = `${f(xb - h)},${f(yb - (tangents[i + 1] ?? 0) * h)}`;
    d += ` C${c1} ${c2} ${at(i + 1)}`;
  }
  return d;
}

/** A closed band between an upper and a lower line over the same xs. */
export function smoothBand(upper: readonly XY[], lower: readonly XY[]): string {
  return `${smoothPath(upper)} ${smoothPath([...lower].reverse(), false)} Z`;
}
