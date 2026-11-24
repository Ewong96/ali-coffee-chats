"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClub, setClubActive } from "@/app/actions/super";
import type { ClubStats } from "@/lib/stats";
import { slugify } from "@/lib/config";

export type ClubRow = {
  id: string;
  slug: string;
  name: string;
  path: string;
  active: boolean;
  isDefault: boolean;
  timezone: string;
  windowStart: string;
  windowEnd: string;
  members: number;
  connected: number;
  admins: string[];
  stats: ClubStats;
};

export default function SuperClubs({ clubs, origin }: { clubs: ClubRow[]; origin: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <div className="space-y-6">
      <section className="card p-6">
        <h2 className="text-lg font-semibold text-stone-900">Create a club</h2>
        <p className="mb-4 text-sm text-stone-500">
          The club gets a private link and one admin. Send that person the link to <span className="font-mono">/c/&lt;link name&gt;/member/login</span>; after signing in with
          Google they can add their eboard and change every setting. Nothing lists clubs publicly.
        </p>
        <form
          ref={formRef}
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setError(null);
            setNotice(null);
            start(async () => {
              const res = await createClub(fd);
              if (!res.ok) return setError(res.error ?? "Could not create the club.");
              formRef.current?.reset();
              setSlug("");
              setSlugTouched(false);
              setNotice(`Created. Students book at ${origin}/c/${res.slug} and the admin signs in at ${origin}/c/${res.slug}/member/login`);
              router.refresh();
            });
          }}
        >
          <div>
            <label className="label" htmlFor="nc-name">Club name</label>
            <input
              id="nc-name"
              name="name"
              className="input"
              required
              maxLength={60}
              placeholder="e.g. Finance Society"
              onChange={(e) => {
                if (!slugTouched) setSlug(slugify(e.target.value));
              }}
            />
          </div>
          <div>
            <label className="label" htmlFor="nc-slug">Link name</label>
            <div className="flex items-center gap-1">
              <span className="text-sm text-stone-400">/c/</span>
              <input
                id="nc-slug"
                name="slug"
                className="input font-mono"
                required
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value.toLowerCase());
                }}
                pattern="[a-z0-9][a-z0-9-]*"
                placeholder="finance-society"
              />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="nc-admin">First admin&apos;s Google email</label>
            <input id="nc-admin" name="adminEmail" type="email" className="input" required placeholder="president@school.edu" />
          </div>
          <div>
            <label className="label" htmlFor="nc-tz">Timezone</label>
            <input id="nc-tz" name="timezone" className="input" defaultValue="America/New_York" />
          </div>
          <div className="flex items-center gap-3 sm:col-span-2">
            <button className="btn-primary" disabled={pending}>{pending ? "Creating…" : "Create club"}</button>
            {error && <span className="text-sm text-red-700">{error}</span>}
          </div>
          {notice && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 sm:col-span-2">{notice}</p>}
        </form>
      </section>

      <section className="card p-6">
        <h2 className="text-lg font-semibold text-stone-900">Clubs</h2>
        <p className="mb-4 text-sm text-stone-500">{clubs.length} club{clubs.length === 1 ? "" : "s"}. Open a club&apos;s admin page to see its members, chats and feedback.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-stone-500">
                <th className="py-2 pr-3">Club</th>
                <th className="py-2 pr-3">Window</th>
                <th className="py-2 pr-3">Eboard</th>
                <th className="py-2 pr-3">Booked on site</th>
                <th className="py-2 pr-3">Logged</th>
                <th className="py-2 pr-3">Cancelled</th>
                <th className="py-2 pr-3">No-shows</th>
                <th className="py-2 pr-3">Students</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 align-top">
              {clubs.map((c) => (
                <tr key={c.id} className={c.active ? "" : "opacity-60"}>
                  <td className="py-2 pr-3">
                    <div className="font-medium text-stone-900">
                      {c.name} {c.isDefault && <span className="ml-1 rounded-full bg-stone-100 px-2 py-0.5 text-xs font-normal text-stone-600">root site</span>}
                      {!c.active && <span className="ml-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-normal text-red-800">closed</span>}
                    </div>
                    <div className="text-stone-500">
                      <a className="underline decoration-stone-300 hover:text-stone-800" href={c.path}>{origin}{c.path}</a>
                    </div>
                    <div className="text-xs text-stone-400">{c.timezone}{c.admins.length ? ` · admin: ${c.admins.join(", ")}` : " · no admin yet"}</div>
                  </td>
                  <td className="py-2 pr-3 whitespace-nowrap text-stone-700">{c.windowStart} → {c.windowEnd}</td>
                  <td className="py-2 pr-3 text-stone-700">{c.members} <span className="text-xs text-stone-400">({c.connected} connected)</span></td>
                  <td className="py-2 pr-3 text-stone-700">{c.stats.confirmedWeb}</td>
                  <td className="py-2 pr-3 text-stone-700">{c.stats.confirmedManual}</td>
                  <td className="py-2 pr-3 text-stone-700">{c.stats.cancelled}</td>
                  <td className="py-2 pr-3 text-stone-700">{c.stats.noShows}</td>
                  <td className="py-2 pr-3 text-stone-700">{c.stats.uniqueStudents}</td>
                  <td className="py-2 text-right whitespace-nowrap">
                    <a className="mr-3 text-xs text-amber-800 hover:underline" href={`${c.path === "/" ? "" : c.path}/admin`}>Admin</a>
                    {!c.isDefault && (
                      <button
                        className="text-xs text-stone-600 hover:text-stone-900"
                        disabled={pending}
                        onClick={() => {
                          if (c.active && !confirm(`Close ${c.name}? Students will see that bookings are closed. Hosts and admins can still sign in.`)) return;
                          setError(null);
                          start(async () => {
                            const res = await setClubActive(c.id, !c.active);
                            if (!res.ok) setError(res.error ?? "Could not update.");
                            router.refresh();
                          });
                        }}
                      >
                        {c.active ? "Close bookings" : "Reopen"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
