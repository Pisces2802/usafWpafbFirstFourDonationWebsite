"use server";

import { z } from "@/lib/zod";

import { type Db, getDb } from "@/db";
import { type AdminUser, requireAdmin } from "@/lib/admin/access";
import { recordAudit } from "@/lib/admin/audit";
import {
  erasePersonRecords,
  findPersonRecords,
  holdsAnything,
  normalizeEmail,
  type PersonRecords,
  requestReference,
  unsubscribeAddress,
} from "@/lib/privacy";

export type PrivacyError = "invalid" | "noDatabase" | "activeMonthly" | "confirmMismatch";
type Failure = { ok: false; error: PrivacyError };

const emailSchema = z.string().trim().pipe(z.email().max(254));

/**
 * Runs a privacy-request step. Inputs come from the client, so each action checks the permission
 * and the address itself. The audit log gets a reference (a hash of the address) instead of the
 * address, so it never keeps details of someone who asked to be forgotten.
 */
const privacyStep = async <TResult>(
  email: unknown,
  run: (db: Db, actor: AdminUser, address: string, reference: string) => Promise<TResult>,
): Promise<TResult | Failure> => {
  const actor = await requireAdmin("privacy:requests");
  const parsed = emailSchema.safeParse(email);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const db = getDb();
  if (!db) return { ok: false, error: "noDatabase" };
  const address = normalizeEmail(parsed.data);
  return run(db, actor, address, requestReference(address));
};

/** Everything held about an address. */
export const lookUpPerson = async (
  email: unknown,
): Promise<{ ok: true; reference: string; records: PersonRecords } | Failure> =>
  privacyStep(email, async (db, actor, address, reference) => {
    const records = await findPersonRecords(db, address);
    await recordAudit(db, {
      actor,
      action: "privacy.looked_up",
      target: reference,
      details: { found: holdsAnything(records) },
    });
    return { ok: true, reference, records };
  });

/**
 * A copy of everything held about an address, as JSON, for answering a request to know or for a
 * copy of one's data. The page turns it into a download for the person to send on.
 */
export const downloadPersonRecords = async (
  email: unknown,
): Promise<{ ok: true; filename: string; json: string } | Failure> =>
  privacyStep(email, async (db, actor, address, reference) => {
    const { hasActiveMonthlyGift, ...records } = await findPersonRecords(db, address);
    await recordAudit(db, { actor, action: "privacy.downloaded", target: reference });
    const copy = {
      generatedAt: new Date().toISOString(),
      ...records,
      monthlyGiftActive: hasActiveMonthlyGift,
      note: "Card details are never stored by this site. Stripe, the payment processor, holds its own payment records.",
    };
    return {
      ok: true,
      filename: `privacy-request-${reference}.json`,
      json: JSON.stringify(copy, null, 2),
    };
  });

/** Stops newsletter emails to an address straight away. */
export const unsubscribePerson = async (
  email: unknown,
): Promise<{ ok: true; changed: boolean } | Failure> =>
  privacyStep(email, async (db, actor, address, reference) => {
    const changed = await unsubscribeAddress(db, address);
    await recordAudit(db, {
      actor,
      action: "privacy.unsubscribed",
      target: reference,
      details: { changed },
    });
    return { ok: true, changed };
  });

/**
 * Erases everything held about an address (see `erasePersonRecords`). The address has to be typed
 * again, since this can't be undone.
 */
export const erasePerson = async (email: unknown, confirmation: unknown) =>
  privacyStep(email, async (db, actor, address, reference) => {
    if (typeof confirmation !== "string" || normalizeEmail(confirmation) !== address) {
      return { ok: false, error: "confirmMismatch" } as const;
    }
    const result = await erasePersonRecords(db, address);
    if (!result.ok) return result;
    const { volunteers, messages, subscribers, donors, gifts } = result;
    await recordAudit(db, {
      actor,
      action: "privacy.erased",
      target: reference,
      details: { volunteers, messages, subscribers, donors, gifts },
    });
    return result;
  });
