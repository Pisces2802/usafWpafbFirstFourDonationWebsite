import "server-only";

import { and, eq, lt, sql } from "drizzle-orm";

import { type RetentionPolicy, retentionConfig } from "@/config/retention";
import type { Db } from "@/db";
import {
  adminAuditEvents,
  contactMessages,
  newsletterSubscribers,
  rateLimits,
  volunteers,
} from "@/db/schema";

const DAY_MS = 86_400_000;

const cutoff = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);

export type RetentionResult = {
  unconfirmedSignups: number;
  volunteers: number;
  messages: number;
  auditEvents: number;
  rateLimits: number;
};

/**
 * Deletes what the site no longer needs to keep, per `retentionConfig`. Safe to run as often as
 * you like; once a day is plenty. Expired rate-limit counters go too: they only ever hold hashed
 * keys, but there's no reason to keep them.
 */
export const applyRetention = async (
  db: Db,
  now = new Date(),
  policy: RetentionPolicy = retentionConfig,
): Promise<RetentionResult> => {
  const count = async (rows: Promise<unknown[]>) => (await rows).length;

  const unconfirmedSignups =
    policy.unconfirmedSignupDays === null
      ? 0
      : await count(
          db
            .delete(newsletterSubscribers)
            .where(
              and(
                eq(newsletterSubscribers.status, "pending"),
                sql`coalesce(${newsletterSubscribers.confirmationSentAt}, ${newsletterSubscribers.createdAt}) < ${cutoff(now, policy.unconfirmedSignupDays).toISOString()}::timestamptz`,
              ),
            )
            .returning({ id: newsletterSubscribers.id }),
        );

  const removedVolunteers =
    policy.volunteerDays === null
      ? 0
      : await count(
          db
            .delete(volunteers)
            .where(lt(volunteers.createdAt, cutoff(now, policy.volunteerDays)))
            .returning({ id: volunteers.id }),
        );

  const messages =
    policy.messageDays === null
      ? 0
      : await count(
          db
            .delete(contactMessages)
            .where(lt(contactMessages.createdAt, cutoff(now, policy.messageDays)))
            .returning({ id: contactMessages.id }),
        );

  const auditEvents =
    policy.auditLogDays === null
      ? 0
      : await count(
          db
            .delete(adminAuditEvents)
            .where(lt(adminAuditEvents.createdAt, cutoff(now, policy.auditLogDays)))
            .returning({ id: adminAuditEvents.id }),
        );

  const expiredLimits = await count(
    db
      .delete(rateLimits)
      .where(lt(rateLimits.expiresAt, now))
      .returning({ key: rateLimits.keyHash }),
  );

  return {
    unconfirmedSignups,
    volunteers: removedVolunteers,
    messages,
    auditEvents,
    rateLimits: expiredLimits,
  };
};
