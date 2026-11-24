import type { Metadata } from "next";
import { clubTitle, getDefaultClub } from "@/lib/club";
import ClubFrame from "@/views/ClubFrame";

export const dynamic = "force-dynamic";

// The default club (ALI) lives at the root URLs, exactly as before multi-club support.
export async function generateMetadata(): Promise<Metadata> {
  const club = await getDefaultClub();
  return { title: clubTitle(club), description: `Book a coffee chat with a ${club.name} eboard member.` };
}

export default async function DefaultClubLayout({ children }: LayoutProps<"/">) {
  const club = await getDefaultClub();
  return <ClubFrame club={club}>{children}</ClubFrame>;
}
