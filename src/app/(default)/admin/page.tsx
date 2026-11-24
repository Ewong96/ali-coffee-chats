import { getDefaultClub } from "@/lib/club";
import AdminPage from "@/views/AdminPage";

export const dynamic = "force-dynamic";

export default async function Page() {
  return <AdminPage club={await getDefaultClub()} />;
}
