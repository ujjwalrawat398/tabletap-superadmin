import 'server-only';
import { cookies } from 'next/headers';
import { db } from '@/server/db';
import { getSessionSecret } from '@/lib/env';
import { signPayload, verifyPayload } from '@/lib/crypto';
import { verifyPassword } from '@/lib/password';
import { rateLimit, AuthError } from '@/server/auth';
import { LOGIN_RATE_LIMIT } from '@/lib/constants';

/**
 * Super admin auth — the TableTap owner account(s).
 *
 * Deliberately separate from staff auth:
 *  - super admins belong to NO restaurant and hold no staff role;
 *  - they sign in at /superadmin/login with their own cookie (tt_super);
 *  - their passwords live in super_admin_credentials (scrypt, same format
 *    as staff_credentials) and never go through Supabase Auth;
 *  - a staff cookie can never satisfy requireSuperAdmin and vice versa —
 *    the cookie payload carries an explicit `sa: true` marker and the
 *    session is re-validated against the super_admins table on every call.
 */
export const SUPER_COOKIE = 'tt_super';

export type SuperAdmin = {
  id: string;
  email: string;
  full_name: string;
};

type SuperCookiePayload = {
  sub: string; // super_admins.id
  email: string;
  name: string;
  sa: true;
  exp: number;
};

const cookieOpts = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
};

export type SuperLoginResult =
  | { ok: true; admin: SuperAdmin }
  | { ok: false; error: string; status?: number };

export async function loginSuperAdmin(email: string, password: string, ip: string): Promise<SuperLoginResult> {
  const normalizedEmail = email.trim().toLowerCase();
  const limited = await rateLimit(
    `superlogin:${ip}:${normalizedEmail}`,
    LOGIN_RATE_LIMIT.attempts,
    LOGIN_RATE_LIMIT.windowSeconds,
  );
  if (!limited.ok) return { ok: false, error: 'Too many attempts. Try again in a few minutes.', status: 429 };

  const row = await db.one<{ id: string; email: string; full_name: string; password_hash: string | null }>(
    `select a.id, a.email, a.full_name, c.password_hash
       from super_admins a left join super_admin_credentials c on c.user_id = a.id
      where lower(a.email) = lower($1) and a.is_active`,
    [normalizedEmail],
  );
  if (!row || !row.password_hash) return { ok: false, error: 'Invalid email or password.', status: 401 };
  if (!(await verifyPassword(password, row.password_hash))) {
    return { ok: false, error: 'Invalid email or password.', status: 401 };
  }

  const admin: SuperAdmin = { id: row.id, email: row.email, full_name: row.full_name };
  await db.query(`update super_admin_credentials set last_login_at = now() where user_id = $1`, [row.id]);
  await setSuperCookie(admin);
  return { ok: true, admin };
}

export async function setSuperCookie(admin: SuperAdmin) {
  const payload: SuperCookiePayload = {
    sub: admin.id,
    email: admin.email,
    name: admin.full_name,
    sa: true,
    exp: Date.now() + 12 * 3600_000, // 12h, like staff
  };
  const jar = await cookies();
  jar.set(SUPER_COOKIE, signPayload(payload, getSessionSecret()), {
    ...cookieOpts,
    expires: new Date(payload.exp),
  });
}

export async function clearSuperCookie() {
  const jar = await cookies();
  jar.delete(SUPER_COOKIE);
}

/** Reads + validates the super admin cookie against the live database row. */
export async function getSuperAdmin(): Promise<SuperAdmin | null> {
  const jar = await cookies();
  const raw = jar.get(SUPER_COOKIE)?.value;
  if (!raw) return null;
  const payload = verifyPayload<SuperCookiePayload>(raw, getSessionSecret());
  if (!payload || payload.sa !== true || payload.exp < Date.now()) return null;

  const row = await db.one<{ id: string; email: string; full_name: string }>(
    `select id, email, full_name from super_admins where id = $1 and is_active`,
    [payload.sub],
  );
  if (!row) return null;
  return { id: row.id, email: row.email, full_name: row.full_name };
}

export async function requireSuperAdmin(): Promise<SuperAdmin> {
  const admin = await getSuperAdmin();
  if (!admin) throw new AuthError('Please sign in as a super admin.', 401);
  return admin;
}
