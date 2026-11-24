import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { clubTitle, getClubBySlug } from "@/lib/club";
import { SLUG_RE } from "@/lib/config";
import ClubFrame from "@/views/ClubFrame";

export const dynamic = "force-dynamic";

async function clubOr404(slug: string) {
  if (!SLUG_RE.test(slug)) notFound();
  const club = await getClubBySlug(slug);
  if (!club) notFound();
  return club;
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const club = await getClubBySlug(slug);
  if (!club) return { title: "Not found" };
  return { title: clubTitle(club), description: `Book a coffee chat with a ${club.name} eboard member.` };
}

/** Every page of a non-default club lives under /c/<slug>. Unknown slugs are a 404; there is no index of clubs. */
export default async function ClubLayout({ children, params }: LayoutProps<"/c/[slug]">) {
  const { slug } = await params;
  const club = await clubOr404(slug);
  return <ClubFrame club={club}>{children}</ClubFrame>;
}
