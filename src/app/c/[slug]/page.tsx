import { notFound } from "next/navigation";
import { getClubBySlug } from "@/lib/club";
import BookPage from "@/views/BookPage";

export const dynamic = "force-dynamic";

export default async function Page({ params, searchParams }: PageProps<"/c/[slug]">) {
  const [{ slug }, { year }] = await Promise.all([params, searchParams]);
  const club = await getClubBySlug(slug);
  if (!club) notFound();
  return <BookPage club={club} rawYear={year} />;
}
