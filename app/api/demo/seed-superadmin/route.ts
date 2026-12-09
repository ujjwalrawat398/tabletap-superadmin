import 'server-only';
import { NextResponse } from 'next/server';
import { db } from '@/server/db';
import { demoAllowed } from '@/server/demo-gate';
import { hashPassword } from '@/lib/password';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Test-only super admin seed, for the automated suites (test:multitenant).
 *
 * Creates superadmin@test.local with the password from
 * TEST_SUPERADMIN_PASSWORD (default 'Test@1234'). Same safety rule as the
 * other demo endpoints: it refuses to run on a real Postgres database and
 * needs DEMO_MODE=on, so a live deploy can never gain a test super admin.
 */
export async function POST() {
  if (!demoAllowed()) {
    return NextResponse.json({ ok: false, error: 'Demo mode is disabled.' }, { status: 403 });
  }
  const email = 'superadmin@test.local';
  const password = process.env.TEST_SUPERADMIN_PASSWORD ?? 'Test@1234';
  try {
    const existing = await db.one<{ id: string }>(
      `select id from super_admins where lower(email) = lower($1)`,
      [email],
    );
    let id = existing?.id;
    if (!id) {
      const created = await db.one<{ id: string }>(
        `insert into super_admins (email, full_name) values ($1, $2) returning id`,
        [email, 'Test Super Admin'],
      );
      id = created?.id;
    }
    if (!id) return NextResponse.json({ ok: false, error: 'Could not create super admin.' }, { status: 500 });
    await db.query(
      `insert into super_admin_credentials (user_id, password_hash) values ($1, $2)
       on conflict (user_id) do update set password_hash = excluded.password_hash`,
      [id, await hashPassword(password)],
    );
    await db.query(`update super_admins set is_active = true where id = $1`, [id]);
    return NextResponse.json({ ok: true, data: { email } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Seed failed';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
