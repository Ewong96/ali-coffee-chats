import { cache } from "react";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Organization } from "@/db/schema";
import { DEFAULT_CLUB_SLUG, type ClubSettings } from "./config";

export type Club = Organization;

/** Club by URL slug, or null. Deduplicated per request. */
export const getClubBySlug = cache(async (slug: string): Promise<Club | null> => {
  const db = await getDb();
  const club = await db.query.organizations.findFirst({ where: eq(schema.organizations.slug, slug.toLowerCase()) });
  return club ?? null;
});

/** The club served at the root URLs. The migration creates it, so it always exists. */
export async function getDefaultClub(): Promise<Club> {
  const club = await getClubBySlug(DEFAULT_CLUB_SLUG);
  if (!club) throw new Error(`Default club "${DEFAULT_CLUB_SLUG}" is missing. Run the migrations.`);
  return club;
}

export const isDefaultClub = (club: Pick<Club, "slug">) => club.slug === DEFAULT_CLUB_SLUG;

/** "" for the default club, "/c/<slug>" for every other club. */
export const basePathFor = (club: Pick<Club, "slug">) => (isDefaultClub(club) ? "" : `/c/${club.slug}`);

/** In-app URL for a club page: clubPath(club, "/member") -> "/member" or "/c/<slug>/member". */
export function clubPath(club: Pick<Club, "slug">, path = "/"): string {
  const base = basePathFor(club);
  if (path === "/" || path === "") return base || "/";
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

export const clubTitle = (club: Pick<Club, "name">) => `${club.name} Coffee Chats`;

/** Serialisable settings for pages and client components. */
export function clubSettings(club: Club): ClubSettings {
  return {
    slug: club.slug,
    name: club.name,
    basePath: basePathFor(club),
    timezone: club.timezone,
    slotMinutes: club.slotMinutes,
    dayStartHour: club.dayStartHour,
    dayEndHour: club.dayEndHour,
    windowStart: club.windowStart,
    windowEnd: club.windowEnd,
    classYears: club.classYears,
  };
}

export const clubYearIds = (club: Pick<Club, "classYears">) => club.classYears.map((y) => y.id);

/** Paths a change inside this club can affect; passed to revalidatePath. */
export function clubPaths(club: Pick<Club, "slug">): string[] {
  return ["/", "/member", "/admin"].map((p) => clubPath(club, p));
}
