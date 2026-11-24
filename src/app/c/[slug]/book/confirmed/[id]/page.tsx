import { notFound } from "next/navigation";
import { getClubBySlug } from "@/lib/club";
import ConfirmedPage from "@/views/ConfirmedPage";

export const dynamic = "force-dynamic";

export default async function Page({ params }: PageProps<"/c/[slug]/book/confirmed/[id]">) {
  const { slug, id } = await params;
  const club = await getClubBySlug(slug);
  if (!club) notFound();
  return <ConfirmedPage club={club} id={id} />;
}
