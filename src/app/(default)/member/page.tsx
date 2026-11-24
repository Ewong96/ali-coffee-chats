import { getDefaultClub } from "@/lib/club";
import MemberPage from "@/views/MemberPage";

export const dynamic = "force-dynamic";

export default async function Page() {
  return <MemberPage club={await getDefaultClub()} />;
}
