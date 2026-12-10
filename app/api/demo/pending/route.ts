import 'server-only';
import { NextResponse } from 'next/server';
import { db } from '@/server/db';
import { demoAllowed } from '@/server/demo-gate';
import { createStaffAccount, AuthError } from '@/server/auth';
import { createRestaurantSchema } from '@/lib/validation';
import { handleApiError } from '@/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Test-only pending-signup creator for the automated suites.
 *
 * The admin app runs its OWN embedded PGlite locally, so its smoke test
 * cannot use the main app's /api/public/signup to make a pending
 * restaurant — this endpoint creates one here instead, with the same
 * shape (approval_status='pending' + owner admin login).
 *
 * Same safety rule as the other demo endpoints: it refuses to run on a
 * real Postgres database and needs DEMO_MODE=on, so a live deploy can
 * never gain a test signup.
 *
 * POST /api/demo/pending { name, slug, phone?, address?, ownerName,
 *   ownerEmail, ownerPassword, planMonths? } — planMonths is ignored;
 *   the plan starts when the super admin approves.
 */
export async function POST(req: Request) {
  try {
    if (!demoAllowed()) {
      return NextResponse.json({ ok: false, error: 'Demo mode is disabled.' }, { status: 403 });
    }
    const raw = await req.json().catch(() => ({}));
    const body = createRestaurantSchema.parse(raw);
    const slug = body.slug.trim().toLowerCase();
    const email = body.ownerEmail.trim().toLowerCase();
    const clash =
      (await db.one(`select 1 from restaurants where lower(slug) = lower($1)`, [slug])) ??
      (await db.one(`select 1 from staff_profiles where lower(email) = lower($1)`, [email]));
    if (clash) {
      throw new AuthError(
        'A restaurant with this URL name or email is already registered.',
        409,
      );
    }
    const restaurant = await db.one<{ id: string }>(
      `insert into restaurants (name, slug, phone, address, subscription_status,
                                approval_status, plan_started_at, plan_ends_at, is_active)
       values ($1,$2,$3,$4,'active','pending', null, null, true) returning id`,
      [body.name.trim(), slug, body.phone?.trim() || null, body.address?.trim() || null],
    );
    if (!restaurant) throw new Error('could not create pending restaurant');
    try {
      const ownerStaffId = await createStaffAccount({
        restaurantId: restaurant.id,
        email,
        password: body.ownerPassword,
        fullName: body.ownerName,
        role: 'admin',
      });
      return NextResponse.json({
        ok: true,
        data: { restaurantId: restaurant.id, ownerStaffId, status: 'pending' as const },
      });
    } catch (err) {
      await db.query(`delete from restaurants where id = $1`, [restaurant.id]).catch(() => undefined);
      throw err;
    }
  } catch (err) {
    return handleApiError(err);
  }
}
