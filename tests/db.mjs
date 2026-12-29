// A throwaway in-memory Postgres loaded with supabase/schema.sql.
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

export const PIN = 'test-pin-only';
export async function makeDb() {
  const db = new PGlite();
  await db.exec('create role anon; create role authenticated;');
  await db.exec(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  await db.query('select game.set_pin($1)', [PIN]);
  const raw = async (fn, ...args) =>
    (await db.query('select public.game_call($1, $2::jsonb) as r', [fn, JSON.stringify(args)])).rows[0].r;
  const call = async (fn, ...args) => {
    const r = await raw(fn, ...args);
    if (r.error) throw new Error(r.error);
    return r.result;
  };
  return { db, raw, call };
}
