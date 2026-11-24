import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { currentEmail, currentMemberships, isSuperAdmin, memberIn, signIn, signOut, DEV_LOGIN_ENABLED, LOGIN_CLUB_COOKIE } from "@/auth";
import type { Club } from "@/lib/club";
import { clubPath } from "@/lib/club";

const ERRORS: Record<string, string> = {
  NotAllowed: "That Google account isn't on the eboard list. Ask an admin to add your email, then try again.",
  AccessDenied: "That Google account isn't on the eboard list. Ask an admin to add your email, then try again.",
  Configuration: "Google sign-in isn't configured yet. Check AUTH_GOOGLE_ID, AUTH_GOOGLE_SECRET and AUTH_SECRET.",
  OAuthCallbackError: "Google sign-in was cancelled or failed. Please try again.",
};

export default async function LoginPage({ club, error }: { club: Club; error: string | string[] | undefined }) {
  const email = await currentEmail();
  const dashboard = clubPath(club, "/member");
  if (email) {
    const me = await memberIn(club, email);
    if (me) redirect(dashboard);
    if (isSuperAdmin(email)) redirect(clubPath(club, "/admin"));
  }
  const message = typeof error === "string" ? (ERRORS[error] ?? "Sign-in failed. Please try again.") : null;
  const slug = club.slug;
  const loginUrl = clubPath(club, "/member/login");

  if (email) {
    // Signed in with Google, but not on this club's board. Show where they do belong.
    const memberships = await currentMemberships();
    return (
      <main className="mx-auto max-w-md px-4 py-20">
        <div className="card p-8">
          <h1 className="text-2xl font-bold text-stone-900">{club.name} eboard sign in</h1>
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            You&apos;re signed in as <b>{email}</b>, but that account isn&apos;t on the {club.name} eboard list. Ask a {club.name} admin to add this
            email, or sign out and use a different Google account.
          </p>
          {memberships.length > 0 && (
            <div className="mt-4 text-sm text-stone-600">
              <div className="label">Your clubs</div>
              <ul className="space-y-1">
                {memberships.map(({ club: c }) => (
                  <li key={c.id}>
                    <Link className="text-amber-800 underline" href={clubPath(c, "/member")}>{c.name} dashboard</Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <form className="mt-6" action={async () => { "use server"; await signOut({ redirectTo: loginUrl }); }}>
            <button type="submit" className="btn-secondary w-full">Sign out</button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-md px-4 py-20">
      <div className="card p-8">
        <h1 className="text-2xl font-bold text-stone-900">{club.name} eboard sign in</h1>
        <p className="mt-2 text-sm text-stone-600">
          Sign in with the Google account you want coffee chats scheduled on. We&apos;ll ask for permission to add events to your calendar
          and to check when you&apos;re busy.
        </p>
        {message && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{message}</p>}
        <form
          className="mt-6"
          action={async () => {
            "use server";
            // Remember which club started the sign-in so a failure comes back to this club's login page.
            (await cookies()).set(LOGIN_CLUB_COOKIE, slug, { path: "/", maxAge: 600, httpOnly: true, sameSite: "lax" });
            await signIn("google", { redirectTo: dashboard });
          }}
        >
          <button type="submit" className="btn-primary w-full">Continue with Google</button>
        </form>
        {DEV_LOGIN_ENABLED && (
          <form
            className="mt-6 rounded-lg border border-dashed border-stone-300 p-4"
            action={async (fd: FormData) => {
              "use server";
              (await cookies()).set(LOGIN_CLUB_COOKIE, slug, { path: "/", maxAge: 600, httpOnly: true, sameSite: "lax" });
              await signIn("dev-login", { email: String(fd.get("email") ?? ""), redirectTo: dashboard });
            }}
          >
            <div className="label">Dev login (local only)</div>
            <div className="flex gap-2">
              <input name="email" type="email" required className="input" placeholder="eboard@school.edu" />
              <button className="btn-secondary whitespace-nowrap">Sign in</button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
