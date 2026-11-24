import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Member, Organization } from "@/db/schema";
import { DEFAULT_CLUB_SLUG, SLUG_RE } from "@/lib/config";
import { DEV_FAKE_TOKEN } from "@/lib/google";

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.freebusy",
].join(" ");

/** Local-only shortcut: sign in as any allow-listed email without Google. Never enabled in production. */
export const DEV_LOGIN_ENABLED = process.env.NODE_ENV !== "production" && process.env.DEV_LOGIN === "true";

/** Cookie set by a club's login page just before Google sign-in, so a failed sign-in returns to that club's login page. */
export const LOGIN_CLUB_COOKIE = "cc_login_club";

/**
 * Site super-admins (SUPER_ADMIN_EMAILS, comma-separated; ADMIN_EMAIL is always included).
 * They can create clubs and act as admin inside every club.
 */
export function superAdminEmails(): Set<string> {
  const list = `${process.env.SUPER_ADMIN_EMAILS ?? ""},${process.env.ADMIN_EMAIL ?? ""}`;
  return new Set(list.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean));
}
export const isSuperAdmin = (email: string | null | undefined) => !!email && superAdminEmails().has(email.toLowerCase());

/** Login page for a club: "/member/login" for the default club, "/c/<slug>/member/login" otherwise. */
export const loginPath = (slug: string) => (slug === DEFAULT_CLUB_SLUG ? "/member/login" : `/c/${slug}/member/login`);

async function loginErrorUrl(error: string): Promise<string> {
  let slug = DEFAULT_CLUB_SLUG;
  try {
    const { cookies } = await import("next/headers");
    const v = (await cookies()).get(LOGIN_CLUB_COOKIE)?.value;
    if (v && SLUG_RE.test(v)) slug = v;
  } catch {
    // outside a request scope; fall back to the default club's login page
  }
  return `${loginPath(slug)}?error=${error}`;
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: "jwt" },
  pages: { signIn: "/member/login", error: "/member/login" },
  providers: [
    ...(DEV_LOGIN_ENABLED
      ? [
          Credentials({
            id: "dev-login",
            name: "Dev login",
            credentials: { email: { label: "Email" } },
            async authorize(creds) {
              const email = String(creds?.email ?? "").toLowerCase();
              return email ? { id: email, email, name: email.split("@")[0] } : null;
            },
          }),
        ]
      : []),
    Google({
      authorization: {
        params: {
          scope: GOOGLE_SCOPES,
          access_type: "offline",
          prompt: "consent",
          include_granted_scopes: "true",
        },
      },
    }),
  ],
  callbacks: {
    // Only eboard members of some club (or a super-admin) may sign in. The person may sit on several
    // boards and therefore have several member rows; they all share one Google account, so the
    // refresh token is written to every row.
    async signIn({ user, account }) {
      const email = user.email?.toLowerCase();
      if (!email) return false;
      const isDev = DEV_LOGIN_ENABLED && account?.provider === "dev-login";
      if (!isDev && account?.provider !== "google") return false;
      const db = await getDb();
      const rows = await db.query.members.findMany({ where: and(eq(schema.members.email, email), eq(schema.members.active, true)) });
      if (!rows.length && !isSuperAdmin(email)) return loginErrorUrl("NotAllowed");
      if (!rows.length) return true;
      const ids = rows.map((r) => r.id);

      if (isDev) {
        // Fake calendar connection so the booking flow can be exercised locally.
        const missing = rows.filter((r) => !r.googleRefreshToken).map((r) => r.id);
        if (missing.length) {
          await db
            .update(schema.members)
            .set({ googleRefreshToken: DEV_FAKE_TOKEN, googleConnectedAt: new Date() })
            .where(inArray(schema.members.id, missing));
        }
        for (const r of rows) {
          if (!r.name && user.name) await db.update(schema.members).set({ name: user.name }).where(eq(schema.members.id, r.id));
        }
        return true;
      }

      const patch: Partial<typeof schema.members.$inferInsert> = {};
      if (user.image) patch.image = user.image;
      if (account.refresh_token) {
        patch.googleRefreshToken = account.refresh_token;
        patch.googleConnectedAt = new Date();
        patch.googleTokenError = null;
      }
      if (Object.keys(patch).length) {
        await db.update(schema.members).set(patch).where(inArray(schema.members.id, ids));
      }
      if (user.name) {
        for (const r of rows) {
          if (!r.name) await db.update(schema.members).set({ name: user.name }).where(eq(schema.members.id, r.id));
        }
      }
      return true;
    },
    async session({ session, token }) {
      if (token.email) session.user.email = token.email;
      return session;
    },
  },
});

/** Lower-cased email of the signed-in Google account, or null. */
export async function currentEmail(): Promise<string | null> {
  const session = await auth();
  return session?.user?.email?.toLowerCase() ?? null;
}

/** The signed-in person's active member row in this club, or null. */
export async function currentMember(club: Pick<Organization, "id">): Promise<Member | null> {
  const email = await currentEmail();
  if (!email) return null;
  return memberIn(club, email);
}

export async function memberIn(club: Pick<Organization, "id">, email: string): Promise<Member | null> {
  const db = await getDb();
  const member = await db.query.members.findFirst({ where: and(eq(schema.members.orgId, club.id), eq(schema.members.email, email.toLowerCase())) });
  return member && member.active ? member : null;
}

export type Membership = { member: Member; club: Organization };

/** Every club the signed-in person is an active member of. */
export async function currentMemberships(): Promise<Membership[]> {
  const email = await currentEmail();
  if (!email) return [];
  const db = await getDb();
  const rows = await db.query.members.findMany({ where: and(eq(schema.members.email, email), eq(schema.members.active, true)) });
  if (!rows.length) return [];
  const clubs = await db.query.organizations.findMany({ where: inArray(schema.organizations.id, rows.map((r) => r.orgId)) });
  const byId = new Map(clubs.map((c) => [c.id, c]));
  return rows.flatMap((member) => {
    const club = byId.get(member.orgId);
    return club ? [{ member, club }] : [];
  });
}

/** Who may act as admin for this club: the club's own admins and site super-admins. */
export async function currentClubAdmin(club: Pick<Organization, "id">): Promise<{ email: string; member: Member | null } | null> {
  const email = await currentEmail();
  if (!email) return null;
  const member = await memberIn(club, email);
  if (member?.isAdmin || isSuperAdmin(email)) return { email, member };
  return null;
}
