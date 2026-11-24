import { notFound } from "next/navigation";
import { getClubBySlug } from "@/lib/club";
import AdminPage from "@/views/AdminPage";

export const dynamic = "force-dynamic";

export default async function Page({ params }: PageProps<"/c/[slug]/admin">) {
  const { slug } = await params;
  const club = await getClubBySlug(slug);
  if (!club) notFound();
  return <AdminPage club={club} />;
}
