import { getDefaultClub } from "@/lib/club";
import LoginPage from "@/views/LoginPage";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: PageProps<"/member/login">) {
  const { error } = await searchParams;
  return <LoginPage club={await getDefaultClub()} error={error} />;
}
