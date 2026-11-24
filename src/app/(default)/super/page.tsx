import { redirect } from "next/navigation";
import { asc } from "drizzle-orm";
import { currentEmail, isSuperAdmin } from "@/auth";
import { getDb, schema } from "@/db";
import SuperClubs, { type ClubRow } from "@/components/SuperClubs";
import { clubPath, isDefaultClub } from "@/lib/club";
import { clubStats } from "@/lib/stats";

export const dynamic = "force-dynamic";

/** Site super-admin: create clubs and see bookings per club. Not linked anywhere public. */
export default async function SuperPage() {
  const email = await currentEmail();
  if (!email) redirect("/member/login");
  if (!isSuperAdmin(email)) redirect("/member");

  const db = await getDb();
  const [clubs, members, bookings, feedback] = await Promise.all([
    db.query.organizations.findMany({ orderBy: asc(schema.organizations.createdAt) }),
    db.query.members.findMany({ columns: { orgId: true, email: true, isAdmin: true, active: true, googleRefreshToken: true } }),
    db.query.bookings.findMany({ columns: { id: true, orgId: true, status: true, source: true, studentEmail: true, endsAt: true } }),
    db.query.feedback.findMany({ columns: { orgId: true, bookingId: true, attended: true } }),
  ]);
  const origin = (process.env.AUTH_URL ?? "").replace(/\/$/, "");
  const totalBookings = bookings.filter((b) => b.status === "confirmed").length;

  const rows: ClubRow[] = clubs.map((c) => {
    const ms = members.filter((m) => m.orgId === c.id && m.active);
    return {
      id: c.id,
      slug: c.slug,
      name: c.name,
      path: clubPath(c),
      active: c.active,
      isDefault: isDefaultClub(c),
      timezone: c.timezone,
      windowStart: c.windowStart,
      windowEnd: c.windowEnd,
      members: ms.length,
      connected: ms.filter((m) => !!m.googleRefreshToken).length,
      admins: ms.filter((m) => m.isAdmin).map((m) => m.email),
      stats: clubStats(
        bookings.filter((b) => b.orgId === c.id),
        feedback.filter((f) => f.orgId === c.id),
      ),
    };
  });

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">All clubs</h1>
          <p className="text-sm text-stone-500">Signed in as {email} (site super-admin).</p>
        </div>
        <div className="flex gap-2 text-sm">
          <span className="rounded-full bg-amber-50 px-3 py-1 text-amber-900"><b>{clubs.length}</b> club{clubs.length === 1 ? "" : "s"}</span>
          <span className="rounded-full bg-emerald-50 px-3 py-1 text-emerald-800"><b>{totalBookings}</b> confirmed chats overall</span>
        </div>
      </div>
      <SuperClubs clubs={rows} origin={origin} />
    </main>
  );
}
