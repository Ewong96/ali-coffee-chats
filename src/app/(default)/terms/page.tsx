import { clubTitle, getDefaultClub } from "@/lib/club";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const club = await getDefaultClub();
  return { title: `Terms · ${clubTitle(club)}` };
}

export default async function TermsPage() {
  const club = await getDefaultClub();
  return (
    <main className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="text-3xl font-bold text-stone-900">Terms of Use</h1>
      <p className="mt-2 text-sm text-stone-500">Last updated November 2026</p>
      <div className="mt-6 space-y-3 text-stone-700">
        <p>
          {clubTitle(club)} is provided by the {club.name} student club to schedule informal conversations between students and club board
          members. Other student clubs may use their own private page inside the tool for the same purpose.
        </p>
        <p>By booking a chat you agree to provide accurate contact details and to attend the time you booked, or to let your host know if you cannot make it.</p>
        <p>The tool is offered as is, without warranties. A club may cancel or reschedule chats, and the tool may be changed or discontinued at any time.</p>
        <p>
          Your information is handled as described in the <a className="underline" href="/privacy">Privacy Policy</a>.
        </p>
      </div>
    </main>
  );
}
