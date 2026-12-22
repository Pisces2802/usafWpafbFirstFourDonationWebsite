/**
 * How long the site keeps personal details before deleting them, in days. `null` keeps them until
 * someone deletes them by hand (or erases them with a privacy request). The privacy policy states
 * these periods, so change it in all three languages whenever a value here changes.
 *
 * The job that applies them runs from `/api/cron/retention` (see `src/lib/retention.ts`).
 */
export const retentionConfig = {
  /**
   * Newsletter sign-ups nobody confirmed. The confirmation link stops working after 7 days, so
   * after this the address is only a record of someone who didn't sign up.
   */
  unconfirmedSignupDays: 30,
  /**
   * Volunteer sign-ups. Waiting on the group's decision (TASKS.md: "Decide data retention
   * periods"); a year or two after sign-up is common.
   */
  volunteerDays: null,
  /** Contact form messages. Waiting on the group's decision, like volunteers. */
  messageDays: null,
  /**
   * Back-office audit log entries. Waiting on the group's decision; keep them at least as long as
   * the group might need to look into something that happened.
   */
  auditLogDays: null,
} as const satisfies Record<string, number | null>;

export type RetentionPolicy = { [Key in keyof typeof retentionConfig]: number | null };
