import { notFound } from "next/navigation";
import { getClubBySlug } from "@/lib/club";
import LoginPage from "@/views/LoginPage";

export const dynamic = "force-dynamic";

export default async function Page({ params, searchParams }: PageProps<"/c/[slug]/member/login">) {
  const [{ slug }, { error }] = await Promise.all([params, searchParams]);
  const club = await getClubBySlug(slug);
  if (!club) notFound();
  return <LoginPage club={club} error={error} />;
}
