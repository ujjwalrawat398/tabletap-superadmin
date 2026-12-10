import 'server-only';
import { NextResponse } from 'next/server';
import { assertSameOrigin, handleApiError } from '@/server/api';
import { auditLog, rateLimit, AuthError } from '@/server/auth';
import { requireSuperAdmin } from '@/server/superadmin';
import { createDemoLoginToken } from '@/server/repos/demo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/superadmin/demo-login — mint a one-time demo sign-in link.
 *
 * Super admin only (session revalidated + same-origin check). The link
 * opens Spice Route's admin in the main app with no password — it works
 * once, for 60 seconds, and only for the demo restaurant. The raw token
 * is returned in the URL and never stored; only its SHA-256 hash is.
 * Rate-limited per super admin so the button cannot be hammered.
 */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const admin = await requireSuperAdmin();
    const limited = await rateLimit(`demo-login:${admin.id}`, 10, 600);
    if (!limited.ok) throw new AuthError('Too many attempts. Try again in a few minutes.', 429);
    const minted = await createDemoLoginToken();
    await auditLog({
      restaurantId: minted.restaurantId,
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'superadmin.demo.login',
      entity: 'restaurants',
      entityId: minted.restaurantId,
      meta: { staffEmail: minted.staffEmail },
    });
    return NextResponse.json({
      ok: true,
      data: { url: minted.url, expiresAt: minted.expiresAt },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
