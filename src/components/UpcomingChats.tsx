"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cancelBooking, retryAllCalendarInvites, retryCalendarInvite } from "@/app/actions/member";
import { fmtDateTime, tzAbbrev } from "@/lib/time";
import { yearLabel, type ClubSettings } from "@/lib/config";

export type ChatRow = {
  id: string;
  studentName: string;
  studentEmail: string;
  studentNotes: string;
  studentYear: string;
  startsAt: string;
  mode: "in_person" | "virtual";
  location: string;
  calendarError: string | null;
  hostName?: string;
};

export default function UpcomingChats({ settings, bookings, showHost = false }: { settings: ClubSettings; bookings: ChatRow[]; showHost?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const failedCount = bookings.filter((b) => b.calendarError).length;
  const tz = settings.timezone;

  if (!bookings.length) return <p className="text-sm text-stone-500">No upcoming chats yet. Once students book, they&apos;ll show up here.</p>;

  return (
    <div>
      {failedCount > 0 && !showHost && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <span>
            {failedCount} chat{failedCount === 1 ? "" : "s"} never got a calendar invite. If you&apos;ve reconnected Google, send them now.
          </span>
          <button
            className="btn-primary"
            disabled={pending}
            onClick={() => {
              setError(null);
              setNotice(null);
              start(async () => {
                const res = await retryAllCalendarInvites(settings.slug);
                if (res.sent) setNotice(`Sent ${res.sent} invite${res.sent === 1 ? "" : "s"}.`);
                if (!res.ok) setError(res.error ?? "Some invites failed.");
                router.refresh();
              });
            }}
          >
            {pending ? "Sending…" : `Send all ${failedCount} invite${failedCount === 1 ? "" : "s"}`}
          </button>
        </div>
      )}
      {notice && <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>}
      {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <ul className="divide-y divide-stone-100">
        {bookings.map((b) => {
          const d = new Date(b.startsAt);
          const isLink = /^https?:\/\//.test(b.location);
          return (
            <li key={b.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="font-medium text-stone-900">
                  {fmtDateTime(d, tz)} <span className="text-stone-400">{tzAbbrev(tz, d)}</span>
                </div>
                <div className="text-sm text-stone-700">
                  {b.studentName}{b.studentYear && <span className="text-stone-500"> · {yearLabel(settings.classYears, b.studentYear)}</span>} · <a className="underline decoration-stone-300" href={`mailto:${b.studentEmail}`}>{b.studentEmail}</a>
                  {showHost && b.hostName && <span className="text-stone-500"> · with {b.hostName}</span>}
                </div>
                <div className="text-sm text-stone-500">
                  {b.mode === "in_person" ? "📍 " : "💻 "}
                  {isLink ? <a className="underline" href={b.location} target="_blank" rel="noreferrer">{b.location}</a> : b.location || (b.mode === "virtual" ? "Google Meet" : "")}
                </div>
                {b.studentNotes && <div className="mt-1 text-sm italic text-stone-600">“{b.studentNotes}”</div>}
                {b.calendarError && (
                  <div className="mt-1 rounded bg-red-50 px-2 py-1 text-xs text-red-700">
                    No calendar invite was sent for this chat.{" "}
                    {/expired or revoked|invalid_grant/i.test(b.calendarError)
                      ? "The host's Google connection had expired; reconnect, then send the invite."
                      : b.calendarError}
                  </div>
                )}
              </div>
              <div className="flex gap-2">
              {b.calendarError && (
                <button
                  className="btn-primary"
                  disabled={pending}
                  onClick={() => {
                    setError(null);
                    setNotice(null);
                    start(async () => {
                      const res = await retryCalendarInvite(settings.slug, b.id);
                      if (!res.ok) setError(res.error ?? "Could not send the invite.");
                      else setNotice(`Invite sent to ${b.studentName}.`);
                      router.refresh();
                    });
                  }}
                >
                  Send invite now
                </button>
              )}
              <button
                className="btn-danger"
                disabled={pending}
                onClick={() => {
                  if (!confirm(`Cancel the chat with ${b.studentName}? They'll get a cancellation from Google Calendar.`)) return;
                  setError(null);
                  start(async () => {
                    const res = await cancelBooking(settings.slug, b.id);
                    if (!res.ok) setError(res.error ?? "Could not cancel.");
                    router.refresh();
                  });
                }}
              >
                Cancel
              </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
