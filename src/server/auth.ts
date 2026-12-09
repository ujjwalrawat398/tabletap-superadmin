import 'server-only';
import { randomUUID } from 'node:crypto';
import { db } from '@/server/db';
import { hashPassword, passwordProblem } from '@/lib/password';

export class AuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------- rate limit
export type RateLimitOk = { ok: true; remaining: number } | { ok: false; retryAfter: number };

/**
 * Fixed-window counter in Postgres so it works across serverless instances.
 * Same table + semantics as the main TableTap app.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<RateLimitOk> {
  const row = await db.one<{ hits: number; window_start: string }>(
    `insert into rate_limits (key, hits, window_start) values ($1, 1, now())
     on conflict (key) do update
       set hits = case when rate_limits.window_start < now() - make_interval(secs => $2)
                       then 1 else rate_limits.hits + 1 end,
           window_start = case when rate_limits.window_start < now() - make_interval(secs => $2)
                               then now() else rate_limits.window_start end
     returning hits, window_start`,
    [key, windowSeconds],
  );
  const hits = row?.hits ?? 1;
  const started = new Date(row?.window_start ?? Date.now()).getTime();
  if (hits > limit) {
    const retryAfter = Math.ceil((started + windowSeconds * 1000 - Date.now()) / 1000);
    return { ok: false, retryAfter: Math.max(1, retryAfter) };
  }
  return { ok: true, remaining: limit - hits };
}

// ---------------------------------------------------------------- staff accounts
/**
 * Creates a restaurant owner's staff login. This admin app talks to the
 * SAME database as the main TableTap app, which runs in pg-direct mode
 * (staff passwords live in staff_credentials as scrypt hashes — never
 * Supabase Auth), so this writes the profile + scrypt hash directly.
 */
export async function createStaffAccount(input: {
  restaurantId: string;
  email: string;
  password: string;
  fullName: string;
  role: 'admin' | 'waiter' | 'kitchen';
}) {
  const problem = passwordProblem(input.password);
  if (problem) throw new AuthError(problem, 400);

  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await db.one(`select 1 from staff_profiles where lower(email) = lower($1)`, [
    normalizedEmail,
  ]);
  if (existing) throw new AuthError('A staff account with this email already exists.', 409);

  const userId = randomUUID();
  const profile = await db.one<{ id: string }>(
    `insert into staff_profiles (restaurant_id, user_id, email, full_name, role)
     values ($1,$2,$3,$4,$5) returning id`,
    [input.restaurantId, userId, normalizedEmail, input.fullName, input.role],
  );
  if (!profile) throw new AuthError('Could not create staff account.', 500);
  await db.query(`insert into staff_credentials (user_id, password_hash) values ($1,$2)`, [
    profile.id,
    await hashPassword(input.password),
  ]);
  return profile.id;
}

// ---------------------------------------------------------------- audit log
export async function auditLog(entry: {
  restaurantId: string;
  actorId?: string | null;
  actorEmail?: string | null;
  action: string;
  entity?: string;
  entityId?: string;
  meta?: Record<string, unknown>;
}) {
  try {
    await db.query(
      `insert into audit_log (restaurant_id, actor_id, actor_email, action, entity, entity_id, meta)
       values ($1,$2,$3,$4,$5,$6,$7)`,
      [
        entry.restaurantId,
        entry.actorId ?? null,
        entry.actorEmail ?? null,
        entry.action,
        entry.entity ?? null,
        entry.entityId ?? null,
        JSON.stringify(entry.meta ?? {}),
      ],
    );
  } catch (err) {
    console.error('[audit] failed', err);
  }
}
