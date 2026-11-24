"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveClubSettings } from "@/app/actions/admin";
import { SLOT_MINUTE_OPTIONS, type ClassYearDef, type ClubSettings } from "@/lib/config";

export type ClubSettingsValues = {
  name: string;
  tagline: string;
  blurb: string;
  timezone: string;
  slotMinutes: number;
  dayStartHour: number;
  dayEndHour: number;
  windowStart: string;
  windowEnd: string;
  minLeadMinutes: number;
  maxActiveBookingsPerStudent: number;
  classYears: ClassYearDef[];
};

const COMMON_ZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "America/Toronto",
  "America/Vancouver",
  "Europe/London",
  "Europe/Paris",
  "Asia/Singapore",
  "Asia/Hong_Kong",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Australia/Sydney",
];

const hourLabel = (h: number) => (h === 0 || h === 24 ? "12 AM" : h === 12 ? "12 PM" : h < 12 ? `${h} AM` : `${h - 12} PM`);

export default function ClubSettingsForm({ settings, values }: { settings: ClubSettings; values: ClubSettingsValues }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        setError(null);
        start(async () => {
          const res = await saveClubSettings(settings.slug, fd);
          if (!res.ok) return setError(res.error ?? "Could not save.");
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
          router.refresh();
        });
      }}
    >
      <div>
        <label className="label" htmlFor="cs-name">Club name</label>
        <input id="cs-name" name="name" className="input" defaultValue={values.name} required maxLength={60} />
        <p className="mt-1 text-xs text-stone-500">Used in page titles, emails and calendar invites (&quot;{values.name} Coffee Chats&quot;).</p>
      </div>
      <div>
        <label className="label" htmlFor="cs-timezone">Timezone</label>
        <input id="cs-timezone" name="timezone" className="input" list="cs-timezones" defaultValue={values.timezone} required />
        <datalist id="cs-timezones">
          {COMMON_ZONES.map((z) => <option key={z} value={z} />)}
        </datalist>
        <p className="mt-1 text-xs text-stone-500">All times are shown and scheduled in this zone.</p>
      </div>

      <div className="sm:col-span-2">
        <label className="label" htmlFor="cs-tagline">Booking page heading <span className="font-normal normal-case text-stone-400">(optional)</span></label>
        <input id="cs-tagline" name="tagline" className="input" defaultValue={values.tagline} maxLength={120} placeholder={`Grab a coffee chat with the ${values.name} eboard`} />
      </div>
      <div className="sm:col-span-2">
        <label className="label" htmlFor="cs-blurb">Extra text under the heading <span className="font-normal normal-case text-stone-400">(optional)</span></label>
        <textarea id="cs-blurb" name="blurb" className="input" rows={2} defaultValue={values.blurb} maxLength={600} placeholder="Anything students should know before booking." />
      </div>

      <div>
        <label className="label" htmlFor="cs-ws">Booking window opens</label>
        <input id="cs-ws" name="windowStart" type="date" className="input" defaultValue={values.windowStart} required />
      </div>
      <div>
        <label className="label" htmlFor="cs-we">Booking window closes</label>
        <input id="cs-we" name="windowEnd" type="date" className="input" defaultValue={values.windowEnd} required />
        <p className="mt-1 text-xs text-stone-500">Both dates inclusive. Change them to run another round.</p>
      </div>

      <div>
        <label className="label" htmlFor="cs-slot">Chat length</label>
        <select id="cs-slot" name="slotMinutes" className="input" defaultValue={values.slotMinutes}>
          {SLOT_MINUTE_OPTIONS.map((m) => <option key={m} value={m}>{m} minutes</option>)}
        </select>
        <p className="mt-1 text-xs text-stone-500">Best set before hosts paint their availability; existing slots that no longer line up are dropped the next time a host saves.</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="label" htmlFor="cs-dsh">Grid starts</label>
          <select id="cs-dsh" name="dayStartHour" className="input" defaultValue={values.dayStartHour}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="cs-deh">Grid ends</label>
          <select id="cs-deh" name="dayEndHour" className="input" defaultValue={values.dayEndHour}>
            {Array.from({ length: 24 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
          </select>
        </div>
      </div>

      <div>
        <label className="label" htmlFor="cs-lead">Minimum notice (minutes)</label>
        <input id="cs-lead" name="minLeadMinutes" type="number" min={0} max={10080} className="input" defaultValue={values.minLeadMinutes} />
        <p className="mt-1 text-xs text-stone-500">Slots starting sooner than this are hidden from students.</p>
      </div>
      <div>
        <label className="label" htmlFor="cs-max">Upcoming chats per student</label>
        <input id="cs-max" name="maxActiveBookingsPerStudent" type="number" min={1} max={10} className="input" defaultValue={values.maxActiveBookingsPerStudent} />
      </div>

      <div className="sm:col-span-2">
        <label className="label" htmlFor="cs-years">Class years <span className="font-normal normal-case text-stone-400">(one per line, in display order)</span></label>
        <textarea id="cs-years" name="classYears" className="input font-mono" rows={Math.max(4, values.classYears.length + 1)} defaultValue={values.classYears.map((y) => y.label).join("\n")} />
        <p className="mt-1 text-xs text-stone-500">Students pick one of these before booking, and hosts choose which ones they chat with. Renaming a year resets who accepts it.</p>
      </div>

      <div className="flex items-center gap-3 sm:col-span-2">
        <button className="btn-primary" disabled={pending}>{pending ? "Saving…" : "Save settings"}</button>
        {saved && <span className="text-sm text-emerald-700">Saved</span>}
        {error && <span className="text-sm text-red-700">{error}</span>}
      </div>
    </form>
  );
}
