#!/usr/bin/env node
/**
 * Creates the TableTap super admin (the owner account that approves
 * restaurants and manages subscriptions). The password NEVER has a default
 * and is never printed — pass it via env:
 *
 *   SUPERADMIN_EMAIL=you@tabletap.in SUPERADMIN_PASSWORD='...' node scripts/seed-superadmin.mjs
 *
 * Local (DATABASE_URL only, or PGLITE_DIR for the embedded database)
 *   -> writes a scrypt hash into super_admin_credentials.
 * Supabase mode (DATABASE_URL + NEXT_PUBLIC_SUPABASE_URL +
 * SUPABASE_SERVICE_ROLE_KEY) -> same thing: super admins never use
 * Supabase Auth, their passwords always live in super_admin_credentials.
 *
 * Run once per deploy (e.g. once against production via migrate + this
 * script), then sign in at /login.
 */
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);

const EMAIL = (process.env.SUPERADMIN_EMAIL ?? '').trim().toLowerCase();
const PASSWORD = process.env.SUPERADMIN_PASSWORD ?? '';
const DATABASE_URL = process.env.DATABASE_URL;

if (!EMAIL || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(EMAIL)) {
  console.error('SUPERADMIN_EMAIL is required (a valid email address).');
  process.exit(1);
}
if (PASSWORD.length < 8 || !/[A-Za-z]/.test(PASSWORD) || !/[0-9]/.test(PASSWORD)) {
  console.error('SUPERADMIN_PASSWORD is required (min 8 chars, letters + numbers).');
  process.exit(1);
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

async function main() {
  console.log('\nTableTap · seeding super admin\n');

  let run;
  let close = async () => {};
  if (DATABASE_URL) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({
      connectionString: DATABASE_URL,
      ssl: /localhost|127\.0\.0\.1/.test(DATABASE_URL) ? undefined : { rejectUnauthorized: false },
    });
    run = (sql, params) => pool.query(sql, params);
    close = () => pool.end();
  } else if (process.env.PGLITE_DIR) {
    const { PGlite } = await import('@electric-sql/pglite');
    const lite = new PGlite(process.env.PGLITE_DIR);
    run = (sql, params) => lite.query(sql, params);
    close = () => lite.close();
  } else {
    console.error(
      'No database to write to. Set DATABASE_URL (Postgres) or PGLITE_DIR (embedded database).',
    );
    process.exit(1);
  }

  const existing = await run(`select id from super_admins where lower(email) = lower($1)`, [EMAIL]);
  let id = existing.rows[0]?.id;
  if (!id) {
    const created = await run(
      `insert into super_admins (email, full_name) values ($1, $2) returning id`,
      [EMAIL, 'TableTap Owner'],
    );
    id = created.rows[0].id;
    console.log(`  ✓ created super admin ${EMAIL}`);
  } else {
    console.log(`  ✓ super admin ${EMAIL} already exists — password updated`);
  }
  await run(
    `insert into super_admin_credentials (user_id, password_hash) values ($1, $2)
     on conflict (user_id) do update set password_hash = excluded.password_hash`,
    [id, await hashPassword(PASSWORD)],
  );
  await run(`update super_admins set is_active = true where id = $1`, [id]);
  await close();
  console.log('\nDone. Sign in at /login.\n');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
