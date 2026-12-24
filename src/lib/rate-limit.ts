import "server-only";

import { createHash } from "node:crypto";
import { isIP } from "node:net";

import { and, eq, lt, sql } from "drizzle-orm";

import { type Db, getDb } from "@/db";
import { rateLimits } from "@/db/schema";

export type RateLimit = { limit: number; windowMs: number };

const hits = new Map<string, number[]>();

/**
 * Sliding-window limiter kept in memory. It only sees requests that reach this server instance,
 * so it's the fallback for when there's no database, not the main limiter.
 */
export const isRateLimitedInMemory = (key: string, { limit, windowMs }: RateLimit) => {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((time) => now - time < windowMs);

  if (recent.length >= limit) {
    hits.set(key, recent);
    return true;
  }

  recent.push(now);
  hits.set(key, recent);

  if (hits.size > 10_000) {
    for (const [entryKey, times] of hits) {
      if (times.every((time) => now - time >= windowMs)) hits.delete(entryKey);
    }
  }

  return false;
};

/** Roughly one call in this many also clears out closed windows. */
const PRUNE_EVERY = 100;

/**
 * Counts one request against `key` in the database and returns the count for the current window.
 * Windows are fixed (they start on multiples of `windowMs`), which lets a burst straddling two
 * windows reach up to twice the limit; that's fine for slowing down form abuse.
 */
const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");

const windowStartOf = (now: Date, windowMs: number) =>
  new Date(Math.floor(now.getTime() / windowMs) * windowMs);

export const recordHit = async (db: Db, key: string, windowMs: number, now = new Date()) => {
  const windowStart = windowStartOf(now, windowMs);
  const keyHash = hashKey(key);

  const [row] = await db
    .insert(rateLimits)
    .values({ keyHash, windowStart, expiresAt: new Date(windowStart.getTime() + windowMs) })
    .onConflictDoUpdate({
      target: [rateLimits.keyHash, rateLimits.windowStart],
      set: { hits: sql`${rateLimits.hits} + 1` },
    })
    .returning({ hits: rateLimits.hits });

  if (Math.random() * PRUNE_EVERY < 1) {
    await db.delete(rateLimits).where(lt(rateLimits.expiresAt, now));
  }

  return row.hits;
};

/** The count `recordHit` has kept for `key` in the current window, without adding to it. */
export const countHits = async (db: Db, key: string, windowMs: number, now = new Date()) => {
  const [row] = await db
    .select({ hits: rateLimits.hits })
    .from(rateLimits)
    .where(
      and(
        eq(rateLimits.keyHash, hashKey(key)),
        eq(rateLimits.windowStart, windowStartOf(now, windowMs)),
      ),
    );
  return row?.hits ?? 0;
};

/** Forgets every count kept for `key`. */
export const clearHits = (db: Db, key: string) =>
  db.delete(rateLimits).where(eq(rateLimits.keyHash, hashKey(key)));

/**
 * Whether `key` has had more than `limit` requests in the current window. Counts are kept in
 * Postgres, so every server instance (and every serverless invocation) shares them. Without a
 * database, or if the query fails, it falls back to this instance's memory rather than blocking
 * people or failing the request.
 */
export const isRateLimited = async (key: string, options: RateLimit) => {
  const db = getDb();
  if (!db) return isRateLimitedInMemory(key, options);

  try {
    return (await recordHit(db, key, options.windowMs)) > options.limit;
  } catch (error) {
    console.error("Rate limit check failed; using this instance's memory", error);
    return isRateLimitedInMemory(key, options);
  }
};

/**
 * A header value as an IP address, or null. Some proxies add a port (`1.2.3.4:5678`,
 * `[::1]:5678`), which is dropped. Anything else isn't an address and is ignored, so free text
 * from a header never reaches rate-limit keys, the sessions table or security emails.
 */
const toIp = (value: string | null | undefined) => {
  const text = value?.trim();
  if (!text || text.length > 64) return null;
  const withoutPort =
    /^\[([^\]]+)\](?::\d+)?$/.exec(text)?.[1] ?? /^(\d+(?:\.\d+){3}):\d+$/.exec(text)?.[1] ?? text;
  return isIP(withoutPort) ? withoutPort.toLowerCase() : null;
};

/**
 * Best-effort client IP from proxy headers. Only as trustworthy as the proxy in front of the app:
 * the host must overwrite `x-forwarded-for` (Vercel does), or a client can pick its own.
 */
export const getClientIp = (headers: Headers) =>
  toIp(headers.get("x-forwarded-for")?.split(",")[0]) ?? toIp(headers.get("x-real-ip"));
