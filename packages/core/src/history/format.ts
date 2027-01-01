/** "1h 5m" or "16m": how Home shows time spent training. */
export function formatMinutes(minutes: number): string {
  const rounded = Math.round(Math.abs(minutes));
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

/** "12.3k" past ten thousand, so a volume total fits on a stat card. */
export function formatCompact(value: number): string {
  const rounded = Math.round(Math.abs(value));
  if (rounded < 10_000) return rounded.toLocaleString();
  if (rounded < 1_000_000) return `${Number((rounded / 1000).toFixed(1))}k`;
  return `${Number((rounded / 1_000_000).toFixed(1))}M`;
}
