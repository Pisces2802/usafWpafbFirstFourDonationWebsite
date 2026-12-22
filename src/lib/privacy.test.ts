import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";

import type { Db } from "@/db";
import * as schema from "@/db/schema";
import {
  erasePersonRecords,
  findPersonRecords,
  holdsAnything,
  requestReference,
  unsubscribeAddress,
} from "@/lib/privacy";
import { applyRetention } from "@/lib/retention";

const { contactMessages, donations, donors, funds, newsletterSubscribers, rateLimits, volunteers } =
  schema;

let db: Db;
let fundId: number;

beforeEach(async () => {
  const testDb = drizzle({ client: new PGlite(), schema, casing: "snake_case" });
  await migrate(testDb, { migrationsFolder: "drizzle" });
  db = testDb as unknown as Db;
  const [fund] = await db
    .insert(funds)
    .values({ slug: "morale" })
    .onConflictDoUpdate({ target: funds.slug, set: { slug: "morale" } })
    .returning({ id: funds.id });
  fundId = fund!.id;
});

const addDonor = async (email: string, subscriptionId: string | null = null) => {
  const [donor] = await db
    .insert(donors)
    .values({
      email,
      firstName: "Dana",
      lastName: "Reyes",
      locale: "en",
      stripeCustomerId: "cus_1",
    })
    .returning({ id: donors.id });
  await db.insert(donations).values({
    donorId: donor!.id,
    fundId,
    amountCents: 2500,
    frequency: subscriptionId ? "monthly" : "one_time",
    status: "succeeded",
    stripeSubscriptionId: subscriptionId,
    tributeType: "memory",
    honoreeName: "Sgt. Pat Reyes",
    locale: "en",
  });
  return donor!.id;
};

const addEverythingElse = async (email: string) => {
  await db.insert(volunteers).values({ name: "Dana", email, locale: "en", interests: ["events"] });
  await db.insert(contactMessages).values({
    name: "Dana",
    email,
    topic: "general",
    message: "Hello there, friends",
    locale: "en",
  });
  await db
    .insert(newsletterSubscribers)
    .values({ email: email.toLowerCase(), locale: "en", status: "subscribed" });
};

describe("privacy requests", () => {
  it("finds every record for an address, whatever its case", async () => {
    await addDonor("Dana@Example.com");
    await addEverythingElse("DANA@example.com");

    const records = await findPersonRecords(db, "  dana@EXAMPLE.com ");

    expect(records.email).toBe("dana@example.com");
    expect(records.donors).toHaveLength(1);
    expect(records.gifts).toHaveLength(1);
    expect(records.volunteers).toHaveLength(1);
    expect(records.messages).toHaveLength(1);
    expect(records.subscriber?.status).toBe("subscribed");
    expect(records.hasActiveMonthlyGift).toBe(false);
    expect(holdsAnything(records)).toBe(true);
  });

  it("reports nothing for an unknown address", async () => {
    await addDonor("someone@example.com");
    expect(holdsAnything(await findPersonRecords(db, "nobody@example.com"))).toBe(false);
  });

  it("unsubscribes straight away, once", async () => {
    await addEverythingElse("dana@example.com");
    expect(await unsubscribeAddress(db, "Dana@example.com")).toBe(true);
    expect(await unsubscribeAddress(db, "dana@example.com")).toBe(false);
    const [row] = await db.select().from(newsletterSubscribers);
    expect(row?.status).toBe("unsubscribed");
  });

  it("erases details but keeps anonymous gift records", async () => {
    const donorId = await addDonor("dana@example.com");
    await addEverythingElse("dana@example.com");
    await addEverythingElse("other@example.com");

    const result = await erasePersonRecords(db, "DANA@example.com");

    expect(result).toEqual({
      ok: true,
      volunteers: 1,
      messages: 1,
      subscribers: 1,
      donors: 1,
      gifts: 1,
    });
    const [donor] = await db.select().from(donors).where(eq(donors.id, donorId));
    expect(donor).toMatchObject({ firstName: "", lastName: "", stripeCustomerId: null });
    expect(donor?.email).not.toContain("dana");
    const [gift] = await db.select().from(donations);
    expect(gift).toMatchObject({ amountCents: 2500, honoreeName: null });
    expect(holdsAnything(await findPersonRecords(db, "dana@example.com"))).toBe(false);
    // Someone else's records are untouched.
    const other = await findPersonRecords(db, "other@example.com");
    expect([other.volunteers.length, other.messages.length]).toEqual([1, 1]);
  });

  it("won't erase while a monthly gift is still charging", async () => {
    await addDonor("dana@example.com", "sub_1");
    await addEverythingElse("dana@example.com");

    expect(await erasePersonRecords(db, "dana@example.com")).toEqual({
      ok: false,
      error: "activeMonthly",
    });
    expect((await db.select().from(volunteers)).length).toBe(1);

    await db
      .insert(schema.subscriptionCancellations)
      .values({ stripeSubscriptionId: "sub_1", cancelledAt: new Date() });
    expect((await erasePersonRecords(db, "dana@example.com")).ok).toBe(true);
  });

  it("gives each address one stable reference that doesn't reveal it", () => {
    expect(requestReference("Dana@example.com ")).toBe(requestReference("dana@example.com"));
    expect(requestReference("dana@example.com")).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe("retention", () => {
  const now = new Date("2027-03-01T12:00:00Z");
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);

  it("deletes stale unconfirmed sign-ups and expired rate limits only", async () => {
    await db.insert(newsletterSubscribers).values([
      { email: "old@example.com", locale: "en", confirmationSentAt: daysAgo(31) },
      { email: "recent@example.com", locale: "en", confirmationSentAt: daysAgo(3) },
      { email: "kept@example.com", locale: "en", status: "subscribed", createdAt: daysAgo(400) },
    ]);
    await db.insert(rateLimits).values([
      { keyHash: "a", windowStart: daysAgo(1), expiresAt: daysAgo(1) },
      { keyHash: "b", windowStart: now, expiresAt: new Date(now.getTime() + 60_000) },
    ]);
    await db
      .insert(volunteers)
      .values({ name: "Old", email: "v@example.com", locale: "en", createdAt: daysAgo(900) });

    const result = await applyRetention(db, now);

    expect(result).toEqual({
      unconfirmedSignups: 1,
      volunteers: 0,
      messages: 0,
      auditEvents: 0,
      rateLimits: 1,
    });
    const left = await db
      .select({ email: newsletterSubscribers.email })
      .from(newsletterSubscribers);
    expect(left.map((row) => row.email).sort()).toEqual(["kept@example.com", "recent@example.com"]);
  });

  it("applies the optional periods once the group sets them", async () => {
    await db.insert(volunteers).values([
      { name: "Old", email: "old@example.com", locale: "en", createdAt: daysAgo(800) },
      { name: "New", email: "new@example.com", locale: "en", createdAt: daysAgo(10) },
    ]);

    const result = await applyRetention(db, now, {
      unconfirmedSignupDays: null,
      volunteerDays: 730,
      messageDays: 365,
      auditLogDays: null,
    });

    expect(result.volunteers).toBe(1);
    expect((await db.select().from(volunteers)).map((row) => row.name)).toEqual(["New"]);
  });
});
