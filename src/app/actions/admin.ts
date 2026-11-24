"use server";

import { randomUUID } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { DateTime } from "luxon";
import { currentClubAdmin } from "@/auth";
import { getDb, schema } from "@/db";
import { clubPaths, clubYearIds, getClubBySlug } from "@/lib/club";
import { parseClassYears } from "@/lib/classYears";
import { SLOT_MINUTE_OPTIONS } from "@/lib/config";
import { isValidTimezone } from "@/lib/time";

type Result = { ok: boolean; error?: string };

/** The club plus the acting admin. Throws if the caller is not an admin of this club (or a super-admin). */
async function requireAdmin(slug: string) {
  const club = await getClubBySlug(slug);
  if (!club) throw new Error("Unknown club");
  const admin = await currentClubAdmin(club);
  if (!admin) throw new Error("Admins only");
  return { club, me: admin.member, email: admin.email };
}

function revalidateClub(club: { slug: string }) {
  for (const p of clubPaths(club)) revalidatePath(p);
}

export async function addMember(slug: string, form: FormData): Promise<Result> {
  const { club } = await requireAdmin(slug);
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const name = String(form.get("name") ?? "").trim().slice(0, 100);
  const title = String(form.get("title") ?? "").trim().slice(0, 100);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "Enter a valid email." };
  const db = await getDb();
  const existing = await db.query.members.findFirst({ where: and(eq(schema.members.orgId, club.id), eq(schema.members.email, email)) });
  if (existing) {
    await db.update(schema.members).set({ active: true, name: name || existing.name, title: title || existing.title }).where(eq(schema.members.id, existing.id));
  } else {
    // Same person already on another board? Reuse their Google connection so they do not have to sign in again.
    const elsewhere = await db.query.members.findFirst({ where: and(eq(schema.members.email, email), ne(schema.members.orgId, club.id)) });
    await db.insert(schema.members).values({
      id: randomUUID(),
      orgId: club.id,
      email,
      name: name || elsewhere?.name || "",
      title,
      image: elsewhere?.image ?? null,
      acceptedYears: clubYearIds(club).join(","),
      googleRefreshToken: elsewhere?.googleRefreshToken ?? null,
      googleConnectedAt: elsewhere?.googleRefreshToken ? elsewhere.googleConnectedAt : null,
      googleTokenError: elsewhere?.googleRefreshToken ? elsewhere.googleTokenError : null,
    });
  }
  revalidateClub(club);
  return { ok: true };
}

export async function setMemberActive(slug: string, id: string, active: boolean): Promise<Result> {
  const { club, me } = await requireAdmin(slug);
  if (id === me?.id && !active) return { ok: false, error: "You cannot deactivate yourself." };
  const db = await getDb();
  await db.update(schema.members).set({ active }).where(and(eq(schema.members.id, id), eq(schema.members.orgId, club.id)));
  revalidateClub(club);
  return { ok: true };
}

export async function setMemberAdmin(slug: string, id: string, isAdmin: boolean): Promise<Result> {
  const { club, me } = await requireAdmin(slug);
  if (id === me?.id && !isAdmin) return { ok: false, error: "You cannot remove your own admin role." };
  const db = await getDb();
  await db.update(schema.members).set({ isAdmin }).where(and(eq(schema.members.id, id), eq(schema.members.orgId, club.id)));
  revalidateClub(club);
  return { ok: true };
}

export async function removeMember(slug: string, id: string): Promise<Result> {
  const { club, me } = await requireAdmin(slug);
  if (id === me?.id) return { ok: false, error: "You cannot remove yourself." };
  const db = await getDb();
  await db.delete(schema.members).where(and(eq(schema.members.id, id), eq(schema.members.orgId, club.id)));
  revalidateClub(club);
  return { ok: true };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const int = (v: unknown, fallback: number) => {
  const n = Number.parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) ? n : fallback;
};

export async function saveClubSettings(slug: string, form: FormData): Promise<Result> {
  const { club } = await requireAdmin(slug);
  const s = (k: string, max: number) => String(form.get(k) ?? "").trim().slice(0, max);

  const name = s("name", 60);
  if (!name) return { ok: false, error: "The club needs a name." };
  const timezone = s("timezone", 80);
  if (!isValidTimezone(timezone)) return { ok: false, error: "Pick a valid timezone, e.g. America/New_York." };
  const slotMinutes = int(form.get("slotMinutes"), club.slotMinutes);
  if (!(SLOT_MINUTE_OPTIONS as readonly number[]).includes(slotMinutes)) return { ok: false, error: "Pick a slot length from the list." };
  const dayStartHour = int(form.get("dayStartHour"), club.dayStartHour);
  const dayEndHour = int(form.get("dayEndHour"), club.dayEndHour);
  if (dayStartHour < 0 || dayStartHour > 23 || dayEndHour < 1 || dayEndHour > 24 || dayEndHour <= dayStartHour) {
    return { ok: false, error: "The day must end after it starts (hours 0–24)." };
  }
  const windowStart = s("windowStart", 10);
  const windowEnd = s("windowEnd", 10);
  if (!DATE_RE.test(windowStart) || !DateTime.fromISO(windowStart).isValid || !DATE_RE.test(windowEnd) || !DateTime.fromISO(windowEnd).isValid) {
    return { ok: false, error: "Enter both booking window dates." };
  }
  if (windowEnd < windowStart) return { ok: false, error: "The booking window must end on or after it starts." };
  const minLeadMinutes = int(form.get("minLeadMinutes"), club.minLeadMinutes);
  if (minLeadMinutes < 0 || minLeadMinutes > 7 * 24 * 60) return { ok: false, error: "Lead time must be between 0 minutes and 7 days." };
  const maxActive = int(form.get("maxActiveBookingsPerStudent"), club.maxActiveBookingsPerStudent);
  if (maxActive < 1 || maxActive > 10) return { ok: false, error: "Bookings per student must be between 1 and 10." };
  const years = parseClassYears(String(form.get("classYears") ?? ""), club.classYears);
  if (typeof years === "string") return { ok: false, error: years };

  const db = await getDb();
  await db
    .update(schema.organizations)
    .set({
      name,
      tagline: s("tagline", 120),
      blurb: s("blurb", 600),
      timezone,
      slotMinutes,
      dayStartHour,
      dayEndHour,
      windowStart,
      windowEnd,
      minLeadMinutes,
      maxActiveBookingsPerStudent: maxActive,
      classYears: years,
    })
    .where(eq(schema.organizations.id, club.id));
  revalidateClub(club);
  revalidatePath("/super");
  return { ok: true };
}
