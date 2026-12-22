import "server-only";
import pg from "pg";

const globals = globalThis as { pool?: pg.Pool };

export function db() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  return (globals.pool ??= new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 }));
}
