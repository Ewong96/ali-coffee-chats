import { getDefaultClub } from "@/lib/club";
import BookPage from "@/views/BookPage";

export const dynamic = "force-dynamic";

export default async function HomePage({ searchParams }: PageProps<"/">) {
  const { year } = await searchParams;
  return <BookPage club={await getDefaultClub()} rawYear={year} />;
}
