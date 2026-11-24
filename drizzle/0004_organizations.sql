-- Multi-club support.
--
-- Hand-written so it is safe on a populated production database and idempotent (re-running it is a no-op):
--   1. create the organizations table and the ALI club (with ALI's previous hard-coded settings),
--   2. add a nullable org_id to members, bookings and feedback,
--   3. backfill every existing row to ALI,
--   4. only then make org_id NOT NULL, add the foreign keys and swap the members email uniqueness
--      from global to per-club.
-- Drizzle runs the whole file in one transaction, so a failure leaves the database untouched.

CREATE TABLE IF NOT EXISTS "organizations" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"tagline" text DEFAULT '' NOT NULL,
	"blurb" text DEFAULT '' NOT NULL,
	"timezone" text DEFAULT 'America/New_York' NOT NULL,
	"slot_minutes" integer DEFAULT 30 NOT NULL,
	"day_start_hour" integer DEFAULT 8 NOT NULL,
	"day_end_hour" integer DEFAULT 22 NOT NULL,
	"window_start" text NOT NULL,
	"window_end" text NOT NULL,
	"min_lead_minutes" integer DEFAULT 60 NOT NULL,
	"max_active_bookings" integer DEFAULT 1 NOT NULL,
	"class_years" jsonb DEFAULT '[{"id":"freshman","label":"Freshman"},{"id":"sophomore","label":"Sophomore"},{"id":"junior","label":"Junior"},{"id":"senior","label":"Senior"}]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
-- ALI, with the values that used to live in src/lib/config.ts.
INSERT INTO "organizations" ("id", "slug", "name", "timezone", "slot_minutes", "day_start_hour", "day_end_hour", "window_start", "window_end", "min_lead_minutes", "max_active_bookings")
VALUES ('00000000-0000-4000-8000-000000000a11', 'ali', 'ALI', 'America/New_York', 30, 8, 22, '2026-09-07', '2026-09-19', 60, 1)
ON CONFLICT ("slug") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "members" ADD COLUMN IF NOT EXISTS "org_id" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "org_id" text;--> statement-breakpoint
ALTER TABLE "feedback" ADD COLUMN IF NOT EXISTS "org_id" text;--> statement-breakpoint
-- Backfill: everything that exists today belongs to ALI.
UPDATE "members" SET "org_id" = (SELECT "id" FROM "organizations" WHERE "slug" = 'ali') WHERE "org_id" IS NULL;--> statement-breakpoint
UPDATE "bookings" b SET "org_id" = m."org_id" FROM "members" m WHERE b."member_id" = m."id" AND b."org_id" IS NULL;--> statement-breakpoint
UPDATE "feedback" f SET "org_id" = m."org_id" FROM "members" m WHERE f."member_id" = m."id" AND f."org_id" IS NULL;--> statement-breakpoint
UPDATE "bookings" SET "org_id" = (SELECT "id" FROM "organizations" WHERE "slug" = 'ali') WHERE "org_id" IS NULL;--> statement-breakpoint
UPDATE "feedback" SET "org_id" = (SELECT "id" FROM "organizations" WHERE "slug" = 'ali') WHERE "org_id" IS NULL;--> statement-breakpoint
ALTER TABLE "members" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "feedback" ALTER COLUMN "org_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "members" DROP CONSTRAINT IF EXISTS "members_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" DROP CONSTRAINT IF EXISTS "bookings_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback" DROP CONSTRAINT IF EXISTS "feedback_org_id_organizations_id_fk";--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Email is now unique per club instead of globally (the same person can sit on two boards).
ALTER TABLE "members" DROP CONSTRAINT IF EXISTS "members_email_unique";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "members_org_email" ON "members" USING btree ("org_id","email");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bookings_org" ON "bookings" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feedback_org" ON "feedback" USING btree ("org_id");
