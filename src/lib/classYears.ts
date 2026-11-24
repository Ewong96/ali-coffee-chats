import { slugify, type ClassYearDef } from "./config";

/**
 * Class years come from a textarea, one label per line. Ids are kept for labels that already exist
 * (so members' "I'll chat with" choices and past bookings keep matching); new labels get a slug id.
 * Returns the list, or an error message.
 */
export function parseClassYears(text: string, existing: ClassYearDef[]): ClassYearDef[] | string {
  const out: ClassYearDef[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const label = raw.trim().replace(/\s+/g, " ").slice(0, 40);
    if (!label) continue;
    const prev = existing.find((y) => y.label.toLowerCase() === label.toLowerCase());
    const id = prev?.id ?? slugify(label);
    if (!id) return `"${label}" needs at least one letter or number.`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label });
  }
  if (!out.length) return "Add at least one class year.";
  if (out.length > 12) return "Keep it to 12 class years or fewer.";
  return out;
}
