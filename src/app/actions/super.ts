"use server";

import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { DateTime } from "luxon";
import { currentEmail, isSuperAdmin } from "@/auth";
import { getDb, schema } from "@/db";
import { clubPaths } from "@/lib/club";
import { DEFAULT_CLASS_YEARS, NEW_CLUB_DEFAULTS, SLUG_RE, slugify } from "@/lib/config";
import { isValidTimezone } from "@/lib/time";

type Result = { ok: boolean; error?: string };

async function requireSuperAdmin(): Promise<string> {
  const email = await currentEmail();
  if (!isSuperAdmin(email)) throw new Error("Super-admins only");
  return email!;
}

/** Slugs that would collide with app routes if the club ever moved to the root. */
const RESERVED = new Set(["admin", "member", "book", "api", "c", "super", "privacy", "terms", "new"]);

/**
 * Create a club with sensible defaults and its first admin. The admin signs in with Google at
 * /c/<slug>/member/login and can then change every setting at /c/<slug>/admin.
 */
export async function createClub(form: FormData): Promise<Result & { slug?: string }> {
  await requireSuperAdmin();
  const name = String(form.get("name") ?? "").trim().slice(0, 60);
  const slug = (String(form.get("slug") ?? "").trim().toLowerCase() || slugify(name)).slice(0, 40);
  const adminEmail = String(form.get("adminEmail") ?? "").trim().toLowerCase();
  const timezone = String(form.get("timezone") ?? "").trim() || NEW_CLUB_DEFAULTS.timezone;
  if (!name) return { ok: false, error: "Give the club a name." };
  if (!SLUG_RE.test(slug) || RESERVED.has(slug)) return { ok: false, error: "The link name may only contain lowercase letters, numbers and dashes." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) return { ok: false, error: "Enter a valid email for the first admin." };
  if (!isValidTimezone(timezone)) return { ok: false, error: "Pick a valid timezone, e.g. America/Chicago." };

  const db = await getDb();
  if (await db.query.organizations.findFirst({ where: eq(schema.organizations.slug, slug) })) {
    return { ok: false, error: `The link name "${slug}" is already taken.` };
  }
  const today = DateTime.now().setZone(timezone);
  const id = randomUUID();
  await db.transaction(async (tx) => {
    await tx.insert(schema.organizations).values({
      id,
      slug,
      name,
      timezone,
      slotMinutes: NEW_CLUB_DEFAULTS.slotMinutes,
      dayStartHour: NEW_CLUB_DEFAULTS.dayStartHour,
      dayEndHour: NEW_CLUB_DEFAULTS.dayEndHour,
      minLeadMinutes: NEW_CLUB_DEFAULTS.minLeadMinutes,
      maxActiveBookingsPerStudent: NEW_CLUB_DEFAULTS.maxActiveBookingsPerStudent,
      // A two-week window starting next Monday; the club admin will change this.
      windowStart: today.plus({ weeks: 1 }).startOf("week").toISODate()!,
      windowEnd: today.plus({ weeks: 3 }).startOf("week").minus({ days: 1 }).toISODate()!,
      classYears: DEFAULT_CLASS_YEARS,
    });
    await tx.insert(schema.members).values({
      id: randomUUID(),
      orgId: id,
      email: adminEmail,
      isAdmin: true,
      acceptedYears: DEFAULT_CLASS_YEARS.map((y) => y.id).join(","),
    });
  });
  revalidatePath("/super");
  return { ok: true, slug };
}

/** An inactive club's booking page tells students chats are closed; hosts and admins can still sign in. */
export async function setClubActive(id: string, active: boolean): Promise<Result> {
  await requireSuperAdmin();
  const db = await getDb();
  const club = await db.query.organizations.findFirst({ where: eq(schema.organizations.id, id) });
  if (!club) return { ok: false, error: "Club not found" };
  await db.update(schema.organizations).set({ active }).where(eq(schema.organizations.id, id));
  revalidatePath("/super");
  for (const p of clubPaths(club)) revalidatePath(p);
  return { ok: true };
}
