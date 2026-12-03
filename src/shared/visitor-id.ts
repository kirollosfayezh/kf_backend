/**
 * The shape of a browser-made visitor id: a UUID, or the short fallback
 * (`v-<time>-<random>`) on browsers without `crypto.randomUUID`. It is used as
 * a room name, a database key and a route parameter, so anything else — an
 * object, a 10 kB string, a path — is refused at the door.
 */
const VISITOR_ID = /^[A-Za-z0-9_-]{8,100}$/;

export function isVisitorId(value: unknown): value is string {
  return typeof value === "string" && VISITOR_ID.test(value);
}
