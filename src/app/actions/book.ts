"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { clubPath, clubTitle, getClubBySlug } from "@/lib/club";
import { bookSlot, type BookingInput } from "@/lib/booking";
import { sendEmail } from "@/lib/email";
import { yearLabel } from "@/lib/config";
import { fmtDateLong, fmtDateTime, fmtTime, tzAbbrev } from "@/lib/time";

export type { BookingInput };
export type BookingResult = { ok: true; id: string } | { ok: false; error: string };

export async function createBooking(slug: string, input: BookingInput): Promise<BookingResult> {
  const club = await getClubBySlug(slug);
  if (!club) return { ok: false, error: "This booking page no longer exists." };

  const res = await bookSlot(club, input);
  if (!res.ok) return res;
  const { booking, member, mode, location, calendarFailed } = res;
  const tz = club.timezone;
  const title = clubTitle(club);

  // Email the host (and the student, if the calendar invite could not be sent) after the response is returned.
  const whenLine = `${fmtDateLong(booking.startsAt, tz)}, ${fmtTime(booking.startsAt, tz)} – ${fmtTime(booking.endsAt, tz)} ${tzAbbrev(tz, booking.startsAt)}`;
  const whereLine = mode === "in_person" ? `In person · ${location}` : location ? `Virtual · ${location}` : "Virtual · Google Meet";
  const appUrl = (process.env.AUTH_URL ?? "").replace(/\/$/, "");
  const hostFirst = (member.name || member.email).split(" ")[0];
  const studentFirst = booking.studentName.split(" ")[0];
  after(async () => {
    await sendEmail({
      fromName: title,
      to: member.email,
      replyTo: booking.studentEmail,
      subject: `New coffee chat: ${booking.studentName} on ${fmtDateTime(booking.startsAt, tz)}`,
      text: [
        `Hi ${hostFirst},`,
        "",
        `${booking.studentName} just booked a ${club.name} coffee chat with you.`,
        "",
        `When:  ${whenLine}`,
        `Where: ${whereLine}`,
        `Who:   ${booking.studentName} <${booking.studentEmail}> · ${yearLabel(club.classYears, booking.studentYear)}`,
        booking.studentNotes ? `\nThey'd like to talk about:\n${booking.studentNotes}` : "",
        "",
        calendarFailed
          ? "Heads up: we couldn't add this to your Google Calendar because your Google connection has expired. Please add it to your calendar yourself and email the student to confirm. Then sign out of the dashboard and sign back in with Google to reconnect, so future bookings work."
          : "It's on your Google Calendar and the student has been sent an invite.",
        appUrl ? `\nYour dashboard: ${appUrl}${clubPath(club, "/member")}` : "",
        "",
        `— ${title}`,
      ]
        .join("\n")
        .replace(/\n{3,}/g, "\n\n"),
    });
    if (calendarFailed) {
      await sendEmail({
        fromName: title,
        to: booking.studentEmail,
        replyTo: member.email,
        subject: `Your ${club.name} coffee chat with ${member.name || "the eboard"} is booked`,
        text: [
          `Hi ${studentFirst},`,
          "",
          `You're booked for a coffee chat with ${member.name || member.email}${member.title ? ` (${member.title})` : ""}.`,
          "",
          `When:  ${whenLine}`,
          `Where: ${whereLine}`,
          "",
          `Your host will follow up from ${member.email}. Reply to this email if you need to reschedule.`,
          "",
          `— ${title}`,
        ].join("\n"),
      });
    }
  });
  revalidatePath(clubPath(club, "/"));
  return { ok: true, id: booking.id };
}
