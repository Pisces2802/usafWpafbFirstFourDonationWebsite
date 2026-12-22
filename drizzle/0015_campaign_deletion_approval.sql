CREATE TYPE "public"."campaign_change_kind" AS ENUM('edit', 'delete');--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "change_kind" "campaign_change_kind";--> statement-breakpoint
-- Changes asked for before this were all edits.
UPDATE "campaigns" SET "change_kind" = 'edit' WHERE "change_requested_at" IS NOT NULL;--> statement-breakpoint
-- Kept by the database too: an approved campaign is only deleted once someone other than whoever
-- asked has approved deleting it (a review with no note, after the request).
CREATE FUNCTION "campaigns_deletion_approved"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."approval" = 'approved' AND (
    OLD."change_kind" IS DISTINCT FROM 'delete'
    OR OLD."proposed_change" IS NOT NULL
    OR OLD."change_reviewed_by_id" IS NULL
    OR OLD."change_reviewed_by_id" IS NOT DISTINCT FROM OLD."change_requested_by_id"
    OR OLD."change_review_note" IS NOT NULL
    OR OLD."change_reviewed_at" IS NULL
    OR OLD."change_reviewed_at" < OLD."change_requested_at"
  ) THEN
    RAISE EXCEPTION 'Deleting an approved campaign needs approval by someone else';
  END IF;
  RETURN OLD;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "campaigns_deletion_approved"
BEFORE DELETE ON "campaigns"
FOR EACH ROW EXECUTE FUNCTION "campaigns_deletion_approved"();
