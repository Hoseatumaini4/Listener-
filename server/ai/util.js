// Small shared helpers for validating AI output.
export const str = (v, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const list = (v, max = 60) => (Array.isArray(v) ? v.slice(0, max) : []);
export const strings = (v, max = 60, width = 2000) => list(v, max).map((x) => str(x, width)).filter(Boolean);

/** Removes duplicates ignoring case, keeping the first spelling and the original order. */
export function unique(values, max = Infinity) {
  const seen = new Set();
  const out = [];
  for (const v of values) {
    const key = String(v).toLowerCase().trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(v);
    if (out.length >= max) break;
  }
  return out;
}
