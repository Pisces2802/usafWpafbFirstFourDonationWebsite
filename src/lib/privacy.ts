import "server-only";

import { createHash } from "node:crypto";

import { and, eq, inArray, isNotNull, notInArray, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import type { Db } from "@/db";
import {
  contactMessages,
  donations,
  donors,
  funds,
  newsletterSubscribers,
  subscriptionCancellations,
  volunteers,
} from "@/db/schema";

/*
 * Privacy requests: someone asks what we hold about them, asks for a copy, asks us to stop
 * emailing them, or asks us to delete it. US state privacy laws give people these rights, and the
 * privacy policy promises them to everyone. Everything is found by email address, the one thing
 * every record has in common, matched without regard to case (forms keep what people typed).
 */

/** The address a request is about, the way records are matched: trimmed and lowercase. */
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

/**
 * A short, stable reference for a request, so the audit log can show a request was handled
 * without keeping the address of someone who asked to be forgotten. Hash the address again to
 * find its entries.
 */
export const requestReference = (email: string) =>
  createHash("sha256").update(normalizeEmail(email)).digest("hex").slice(0, 12);

const sameEmail = (column: AnyPgColumn, email: string): SQL =>
  sql`lower(${column}) = ${normalizeEmail(email)}`;

/** What a donor erased in a privacy request is left as: gift records, with no one attached. */
const erasedEmail = (donorId: number) => `erased-${donorId}@erased.invalid`;

export const findPersonRecords = async (db: Db, email: string) => {
  const address = normalizeEmail(email);

  const [donorRows, volunteerRows, messageRows, subscriberRows] = await Promise.all([
    db
      .select({
        id: donors.id,
        firstName: donors.firstName,
        lastName: donors.lastName,
        email: donors.email,
        locale: donors.locale,
        hasStripeCustomer: sql<boolean>`${donors.stripeCustomerId} is not null`,
        createdAt: donors.createdAt,
      })
      .from(donors)
      .where(sameEmail(donors.email, address)),
    db
      .select({
        id: volunteers.id,
        name: volunteers.name,
        email: volunteers.email,
        phone: volunteers.phone,
        affiliation: volunteers.affiliation,
        interests: volunteers.interests,
        availability: volunteers.availability,
        locale: volunteers.locale,
        createdAt: volunteers.createdAt,
      })
      .from(volunteers)
      .where(sameEmail(volunteers.email, address)),
    db
      .select({
        id: contactMessages.id,
        name: contactMessages.name,
        email: contactMessages.email,
        topic: contactMessages.topic,
        message: contactMessages.message,
        locale: contactMessages.locale,
        createdAt: contactMessages.createdAt,
      })
      .from(contactMessages)
      .where(sameEmail(contactMessages.email, address)),
    db
      .select({
        email: newsletterSubscribers.email,
        status: newsletterSubscribers.status,
        locale: newsletterSubscribers.locale,
        confirmedAt: newsletterSubscribers.confirmedAt,
        unsubscribedAt: newsletterSubscribers.unsubscribedAt,
        createdAt: newsletterSubscribers.createdAt,
      })
      .from(newsletterSubscribers)
      .where(eq(newsletterSubscribers.email, address)),
  ]);

  const donorIds = donorRows.map((donor) => donor.id);
  const giftRows =
    donorIds.length === 0
      ? []
      : await db
          .select({
            id: donations.id,
            createdAt: donations.createdAt,
            amountCents: donations.amountCents,
            feeCoveredCents: donations.feeCoveredCents,
            refundedCents: donations.refundedCents,
            currency: donations.currency,
            frequency: donations.frequency,
            status: donations.status,
            fund: funds.slug,
            tributeType: donations.tributeType,
            honoreeName: donations.honoreeName,
            stripeSubscriptionId: donations.stripeSubscriptionId,
          })
          .from(donations)
          .innerJoin(funds, eq(donations.fundId, funds.id))
          .where(inArray(donations.donorId, donorIds))
          .orderBy(donations.createdAt);

  const activeMonthly =
    donorIds.length === 0
      ? []
      : await db
          .selectDistinct({ id: donations.stripeSubscriptionId })
          .from(donations)
          .where(
            and(
              inArray(donations.donorId, donorIds),
              isNotNull(donations.stripeSubscriptionId),
              notInArray(
                donations.stripeSubscriptionId,
                db
                  .select({ id: subscriptionCancellations.stripeSubscriptionId })
                  .from(subscriptionCancellations),
              ),
            ),
          );

  return {
    email: address,
    donors: donorRows,
    gifts: giftRows.map(({ stripeSubscriptionId, ...gift }) => ({
      ...gift,
      isMonthlyPlan: stripeSubscriptionId !== null,
    })),
    /** A monthly gift that's still charging. Erasing waits until it's cancelled. */
    hasActiveMonthlyGift: activeMonthly.length > 0,
    volunteers: volunteerRows,
    messages: messageRows,
    subscriber: subscriberRows[0] ?? null,
  };
};

export type PersonRecords = Awaited<ReturnType<typeof findPersonRecords>>;

/** Whether a lookup found anything at all. */
export const holdsAnything = (records: PersonRecords) =>
  records.donors.length > 0 ||
  records.volunteers.length > 0 ||
  records.messages.length > 0 ||
  records.subscriber !== null;

/**
 * Stops newsletter emails to an address, as if they had used the link in an email. Returns
 * whether anything changed. CAN-SPAM gives us 10 business days; this is immediate.
 */
export const unsubscribeAddress = async (db: Db, email: string, now = new Date()) => {
  const updated = await db
    .update(newsletterSubscribers)
    .set({ status: "unsubscribed", unsubscribedAt: now })
    .where(
      and(
        eq(newsletterSubscribers.email, normalizeEmail(email)),
        sql`${newsletterSubscribers.status} <> 'unsubscribed'`,
      ),
    )
    .returning({ id: newsletterSubscribers.id });
  return updated.length > 0;
};

export type ErasureResult =
  | {
      ok: true;
      volunteers: number;
      messages: number;
      subscribers: number;
      donors: number;
      gifts: number;
    }
  | { ok: false; error: "activeMonthly" };

/**
 * Deletes everything held about an address, in one transaction. Volunteer sign-ups, messages and
 * the newsletter entry are deleted outright. Gift records stay, because the group must keep its
 * accounts, but nothing on them points to a person any more: the donor's name and email are
 * replaced, the Stripe customer link is dropped, and the names of people gifts honoured are
 * cleared. Stripe keeps its own copy of payments, which the group deletes in Stripe.
 *
 * Refused while a monthly gift is still charging: the next payment would bring the donor back.
 * Cancel it first (the donor can, from Manage giving, or the group in Stripe).
 */
export const erasePersonRecords = async (db: Db, email: string): Promise<ErasureResult> => {
  const address = normalizeEmail(email);
  const records = await findPersonRecords(db, address);
  if (records.hasActiveMonthlyGift) return { ok: false, error: "activeMonthly" };

  return db.transaction(async (tx) => {
    const removedVolunteers = await tx
      .delete(volunteers)
      .where(sameEmail(volunteers.email, address))
      .returning({ id: volunteers.id });
    const removedMessages = await tx
      .delete(contactMessages)
      .where(sameEmail(contactMessages.email, address))
      .returning({ id: contactMessages.id });
    const removedSubscribers = await tx
      .delete(newsletterSubscribers)
      .where(eq(newsletterSubscribers.email, address))
      .returning({ id: newsletterSubscribers.id });

    let gifts = 0;
    for (const donor of records.donors) {
      await tx
        .update(donors)
        .set({
          firstName: "",
          lastName: "",
          email: erasedEmail(donor.id),
          stripeCustomerId: null,
          marketingOptIn: false,
        })
        .where(eq(donors.id, donor.id));
      const cleared = await tx
        .update(donations)
        .set({ honoreeName: null })
        .where(eq(donations.donorId, donor.id))
        .returning({ id: donations.id });
      gifts += cleared.length;
    }

    return {
      ok: true,
      volunteers: removedVolunteers.length,
      messages: removedMessages.length,
      subscribers: removedSubscribers.length,
      donors: records.donors.length,
      gifts,
    };
  });
};
