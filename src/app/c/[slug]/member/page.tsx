import { notFound } from "next/navigation";
import { getClubBySlug } from "@/lib/club";
import MemberPage from "@/views/MemberPage";

export const dynamic = "force-dynamic";

export default async function Page({ params }: PageProps<"/c/[slug]/member">) {
  const { slug } = await params;
  const club = await getClubBySlug(slug);
  if (!club) notFound();
  return <MemberPage club={club} />;
}
