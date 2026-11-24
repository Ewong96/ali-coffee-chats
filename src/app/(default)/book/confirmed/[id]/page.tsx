import { getDefaultClub } from "@/lib/club";
import ConfirmedPage from "@/views/ConfirmedPage";

export const dynamic = "force-dynamic";

export default async function Page({ params }: PageProps<"/book/confirmed/[id]">) {
  const { id } = await params;
  return <ConfirmedPage club={await getDefaultClub()} id={id} />;
}
