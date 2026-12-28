type Fields = Record<string, unknown>;

/** The same content, in whatever order the fields are. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => same(x, (b as unknown[])[i]));
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!same((a as Fields)[k], (b as Fields)[k])) return false;
  return true;
}
