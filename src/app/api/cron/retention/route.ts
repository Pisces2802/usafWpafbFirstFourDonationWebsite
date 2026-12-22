import { createHash, timingSafeEqual } from "node:crypto";

import { getDb } from "@/db";
import { env } from "@/env";
import { applyRetention } from "@/lib/retention";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Compares the bearer token with `CRON_SECRET` in constant time. */
const isAuthorized = (header: string | null, secret: string) =>
  header !== null && timingSafeEqual(digest(header), digest(`Bearer ${secret}`));

/**
 * Deletes personal data past its retention period (`src/config/retention.ts`). Call it once a day
 * from a scheduler with `Authorization: Bearer <CRON_SECRET>`; Vercel Cron does this by itself.
 * Answers 503 until `CRON_SECRET` and a database are set, so a missing secret never opens it up.
 */
export const GET = async (request: Request) => {
  const secret = env.CRON_SECRET;
  const db = getDb();
  if (!secret || !db) return Response.json({ error: "unavailable" }, { status: 503 });
  if (!isAuthorized(request.headers.get("authorization"), secret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const deleted = await applyRetention(db);
    return Response.json({ ok: true, deleted }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Retention job failed", error);
    return Response.json({ error: "failed" }, { status: 500 });
  }
};
