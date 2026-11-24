import { and, desc, eq, inArray } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { currentClubAdmin } from "@/auth";
import { getDb, schema } from "@/db";
import { getClubBySlug, getDefaultClub } from "@/lib/club";
import { yearLabel } from "@/lib/config";
import { fmtDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";

const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV of one club's chat feedback. `?club=<slug>` picks the club (default: the root club). Club admins only. */
export async function GET(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get("club");
  const club = slug ? await getClubBySlug(slug) : await getDefaultClub();
  if (!club) return new Response("Not found", { status: 404 });
  const admin = await currentClubAdmin(club);
  if (!admin) return new Response("Forbidden", { status: 403 });
  const db = await getDb();
  const rows = await db.query.feedback.findMany({ where: eq(schema.feedback.orgId, club.id), orderBy: desc(schema.feedback.updatedAt) });
  const bookings = rows.length
    ? await db.query.bookings.findMany({ where: and(eq(schema.bookings.orgId, club.id), inArray(schema.bookings.id, rows.map((r) => r.bookingId))) })
    : [];
  const members = await db.query.members.findMany({ where: eq(schema.members.orgId, club.id) });
  const bookingById = new Map(bookings.map((b) => [b.id, b]));
  const memberById = new Map(members.map((m) => [m.id, m]));
  const tz = club.timezone;

  const header = ["Chat date", "Student name", "Student email", "Class year", "Host", "Host email", "Attended", "Program", "Fit rating (1-5)", "Notes", "Student topics", "Source", "Feedback updated"];
  const lines = [header.map(csvCell).join(",")];
  for (const f of rows) {
    const b = bookingById.get(f.bookingId);
    const m = memberById.get(f.memberId);
    lines.push(
      [
        b ? fmtDateTime(b.startsAt, tz) : "",
        b?.studentName ?? "",
        b?.studentEmail ?? "",
        b?.studentYear ? yearLabel(club.classYears, b.studentYear) : "",
        m?.name || m?.email || "",
        m?.email ?? "",
        f.attended ? "Yes" : "No-show",
        f.program,
        f.rating ?? "",
        f.notes,
        b?.studentNotes ?? "",
        b?.source === "manual" ? "Logged by host" : "Booked on site",
        fmtDateTime(f.updatedAt, tz),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return new Response("﻿" + lines.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${club.slug}-coffee-chat-feedback.csv"`,
    },
  });
}
