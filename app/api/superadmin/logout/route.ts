import 'server-only';
import { NextResponse } from 'next/server';
import { clearSuperCookie } from '@/server/superadmin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  await clearSuperCookie();
  return NextResponse.json({ ok: true, data: { signedOut: true } });
}
