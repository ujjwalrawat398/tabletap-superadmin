import 'server-only';
import { NextResponse } from 'next/server';
import { assertSameOrigin, clientIp, handleApiError, jsonError, parseBody } from '@/server/api';
import { loginSuperAdmin } from '@/server/superadmin';
import { loginSchema } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const body = await parseBody(req, loginSchema);
    const result = await loginSuperAdmin(body.email, body.password, clientIp(req));
    if (!result.ok) return jsonError(result.error, result.status ?? 401);
    return NextResponse.json({
      ok: true,
      data: { admin: result.admin, redirect: '/' },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
