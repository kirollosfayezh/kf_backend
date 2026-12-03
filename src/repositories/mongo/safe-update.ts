/**
 * The fields a generic `update(id, data)` may write.
 *
 * `data` is often a request body from the dashboard. Handed to Mongoose as it
 * came, a key such as `$unset`, `$rename` or `$inc` is an update *operator*
 * and a dotted key reaches into any nested path — so one stolen admin token
 * could rewrite a document in ways no screen offers. Only plain top-level
 * fields pass, and they are always applied with `$set`. The identity fields
 * are never writable.
 */
const NEVER = new Set(["_id", "id", "__v"]);

export function safeSet(data: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!data || typeof data !== "object" || Array.isArray(data)) return out;
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (!key || key.startsWith("$") || key.includes(".") || NEVER.has(key)) continue;
    if (value === undefined) continue;
    out[key] = value;
  }
  return out;
}
