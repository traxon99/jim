/**
 * The exercise card's title and the details under it (#1032): catalog names
 * like "Barbell Bench Press - Medium Grip" read as "Bench Press" over
 * "Barbell · Medium grip · Chest". The equipment prefix drops from the title
 * only when it matches the exercise's equipment, so a user's own names keep
 * every word.
 */
export function exerciseHeading(exercise: {
  name: string;
  equipment: string | null;
  primaryMuscles: readonly string[];
}): { title: string; details: string[] } {
  const [base = exercise.name, ...rest] = exercise.name.split(" - ");
  const variant = rest.join(" - ").trim();
  const equipment = exercise.equipment?.trim() ?? "";

  let title = base.trim();
  if (equipment && title.toLowerCase().startsWith(`${equipment.toLowerCase()} `)) {
    const stripped = title.slice(equipment.length).trim();
    if (stripped) title = stripped;
  }
  if (!title) title = exercise.name;

  const details = [
    equipment ? sentenceCase(equipment) : null,
    variant ? sentenceCase(variant) : null,
    exercise.primaryMuscles[0] ? sentenceCase(exercise.primaryMuscles[0]) : null,
  ].filter((detail): detail is string => Boolean(detail));
  return { title, details: [...new Set(details)] };
}

function sentenceCase(text: string): string {
  const lower = text.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}
