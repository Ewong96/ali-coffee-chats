import * as schema from "./schema";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { mkdirSync } from "node:fs";
import { DEFAULT_CLUB_SLUG } from "@/lib/config";

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;

type Holder = { promise?: Promise<DB> };
const holder: Holder = ((globalThis as unknown as { __aliDb?: Holder }).__aliDb ??= {});

async function create(): Promise<DB> {
  const url = process.env.DATABASE_URL;
  let db: DB;
  if (url) {
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: url, max: 5 });
    const d = drizzle(pool, { schema });
    await migrate(d, { migrationsFolder: path.join(process.cwd(), "drizzle") });
    db = d as unknown as DB;
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    // PGLITE_DIR lets tests point at a throwaway database; the default is the local dev database.
    const dir = process.env.PGLITE_DIR || path.join(process.cwd(), ".data", "pglite");
    mkdirSync(dir, { recursive: true });
    const client = new PGlite(dir);
    const d = drizzle(client, { schema });
    await migrate(d, { migrationsFolder: path.join(process.cwd(), "drizzle") });
    db = d as unknown as DB;
  }
  await ensureAdmin(db);
  return db;
}

/** ADMIN_EMAIL is always an admin of the default club (ALI), so the owner can never be locked out. */
async function ensureAdmin(db: DB) {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) return;
  const club = await db.query.organizations.findFirst({ where: eq(schema.organizations.slug, DEFAULT_CLUB_SLUG) });
  if (!club) return;
  const existing = await db.query.members.findFirst({ where: and(eq(schema.members.orgId, club.id), eq(schema.members.email, email)) });
  if (!existing) {
    await db.insert(schema.members).values({ id: randomUUID(), orgId: club.id, email, isAdmin: true, name: "", acceptedYears: club.classYears.map((y) => y.id).join(",") });
  } else if (!existing.isAdmin) {
    await db.update(schema.members).set({ isAdmin: true }).where(eq(schema.members.id, existing.id));
  }
}

export function getDb(): Promise<DB> {
  if (!holder.promise) {
    holder.promise = create().catch((err) => {
      holder.promise = undefined; // allow a retry on the next request
      throw err;
    });
  }
  return holder.promise;
}

export { schema };
