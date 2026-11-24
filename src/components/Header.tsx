import Link from "next/link";
import { currentEmail, isSuperAdmin, memberIn } from "@/auth";
import type { Club } from "@/lib/club";
import { clubPath, clubTitle } from "@/lib/club";

export default async function Header({ club }: { club: Club }) {
  let email: string | null = null;
  let me: Awaited<ReturnType<typeof memberIn>> = null;
  try {
    email = await currentEmail();
    me = email ? await memberIn(club, email) : null;
  } catch {
    me = null;
  }
  const superAdmin = isSuperAdmin(email);
  const link = "rounded-md px-3 py-1.5 text-stone-600 hover:bg-stone-100 hover:text-stone-900";
  return (
    <header className="border-b border-stone-200 bg-white/80 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <Link href={clubPath(club)} className="flex items-center gap-2 font-semibold text-stone-900">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-amber-800 text-white">☕</span>
          {clubTitle(club)}
        </Link>
        <nav className="flex items-center gap-1 text-sm">
          <Link href={clubPath(club)} className={link}>Book a chat</Link>
          <Link href={clubPath(club, "/member")} className={link}>
            {me ? "My availability" : "Eboard login"}
          </Link>
          {(me?.isAdmin || superAdmin) && (
            <Link href={clubPath(club, "/admin")} className={link}>Admin</Link>
          )}
          {superAdmin && (
            <Link href="/super" className={link}>All clubs</Link>
          )}
        </nav>
      </div>
    </header>
  );
}
