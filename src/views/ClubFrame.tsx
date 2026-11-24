import Header from "@/components/Header";
import type { Club } from "@/lib/club";
import { clubTitle } from "@/lib/club";

/** Header + footer for every page of a club. Used by the root (default club) layout and by /c/[slug]. */
export default function ClubFrame({ club, children }: { club: Club; children: React.ReactNode }) {
  return (
    <>
      <Header club={club} />
      <div className="flex-1">{children}</div>
      <footer className="py-8 text-center text-xs text-stone-400">
        {clubTitle(club)} · <a className="hover:text-stone-600" href="/privacy">Privacy</a> · <a className="hover:text-stone-600" href="/terms">Terms</a>
      </footer>
    </>
  );
}
