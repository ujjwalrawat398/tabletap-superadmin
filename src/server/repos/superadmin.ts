import 'server-only';
import { db } from '@/server/db';
import { createStaffAccount } from '@/server/auth';
import { effectiveStatus, type SubscriptionStatus } from '@/server/subscription';
import { AuthError } from '@/server/auth';

/**
 * Super admin restaurant management. Every function here is only ever
 * called behind requireSuperAdmin() — a super admin may touch ANY
 * restaurant, which is exactly why no staff session may reach this code.
 */

export type RestaurantRow = {
  id: string;
  name: string;
  slug: string;
  phone: string | null;
  address: string | null;
  is_active: boolean;
  subscription_status: 'active' | 'suspended' | 'cancelled';
  plan_started_at: string | null;
  plan_ends_at: string | null;
  suspended_reason: string | null;
  cancelled_at: string | null;
  cancelled_reason: string | null;
  created_at: string;
  staff_count: number;
  table_count: number;
  order_count: number;
  status: SubscriptionStatus;
};

export async function listRestaurants(): Promise<RestaurantRow[]> {
  const rows = await db.query<any>(
    `select r.*,
            (select count(*)::int from staff_profiles s where s.restaurant_id = r.id) as staff_count,
            (select count(*)::int from tables t where t.restaurant_id = r.id) as table_count,
            (select count(*)::int from orders o where o.restaurant_id = r.id) as order_count
       from restaurants r order by r.created_at desc`,
  );
  return rows.map((r) => ({ ...r, status: effectiveStatus(r) }));
}

export async function getRestaurantForSuperAdmin(restaurantId: string): Promise<RestaurantRow | null> {
  const row = await db.one<any>(
    `select r.*,
            (select count(*)::int from staff_profiles s where s.restaurant_id = r.id) as staff_count,
            (select count(*)::int from tables t where t.restaurant_id = r.id) as table_count,
            (select count(*)::int from orders o where o.restaurant_id = r.id) as order_count
       from restaurants r where r.id = $1`,
    [restaurantId],
  );
  return row ? { ...row, status: effectiveStatus(row) } : null;
}

export type CreateRestaurantInput = {
  name: string;
  slug: string;
  phone?: string | null;
  address?: string | null;
  ownerName: string;
  ownerEmail: string;
  ownerPassword: string;
  planMonths: number; // 0 = no expiry set (stays active until suspended/cancelled)
};

/**
 * Onboards a restaurant: creates the restaurant row (active, plan starts
 * now) plus its first admin (owner) staff login, atomically. The owner then
 * adds tables, menu and the rest of the staff from their own admin panel.
 */
export async function createRestaurant(input: CreateRestaurantInput) {
  const slug = input.slug.trim().toLowerCase();
  const existing = await db.one(`select 1 from restaurants where lower(slug) = lower($1)`, [slug]);
  if (existing) throw new AuthError('A restaurant with this URL name already exists.', 409);

  const planEndsAt =
    input.planMonths > 0 ? new Date(Date.now() + input.planMonths * 30 * 86400_000).toISOString() : null;

  // Sequential, not one transaction: createStaffAccount writes through the
  // shared `db` facade, so it could not see an uncommitted restaurant row
  // from another connection. If the owner login fails, the empty restaurant
  // row is removed again so no half-onboarded restaurant is left behind.
  const restaurant = await db.one<{ id: string }>(
    `insert into restaurants (name, slug, phone, address, subscription_status,
                              plan_started_at, plan_ends_at, is_active)
     values ($1,$2,$3,$4,'active', now(), $5, true) returning id`,
    [input.name.trim(), slug, input.phone?.trim() || null, input.address?.trim() || null, planEndsAt],
  );
  if (!restaurant) throw new Error('could not create restaurant');

  try {
    const staffId = await createStaffAccount({
      restaurantId: restaurant.id,
      email: input.ownerEmail,
      password: input.ownerPassword,
      fullName: input.ownerName,
      role: 'admin',
    });
    return { restaurantId: restaurant.id, ownerStaffId: staffId, planEndsAt };
  } catch (err) {
    await db.query(`delete from restaurants where id = $1`, [restaurant.id]).catch(() => undefined);
    throw err;
  }
}

export type SetStatusInput = {
  restaurantId: string;
  status: 'active' | 'suspended' | 'cancelled';
  reason?: string | null;
  /** Required when cancelling — the panel asks "are you sure?" first. */
  confirm?: boolean;
  /** Months to extend the plan by when reactivating (1-36). */
  extendMonths?: number | null;
};

/**
 * Suspend / cancel / reactivate a restaurant. Cancellation is immediate:
 * every gate re-reads the row, so guest pages, staff logins and admin all
 * stop at once. Reactivating an expired plan needs an extension, otherwise
 * it would flip straight back to "expired".
 */
export async function setRestaurantStatus(input: SetStatusInput) {
  const row = await db.one<{
    id: string;
    name: string;
    subscription_status: string;
    plan_ends_at: string | null;
    is_active: boolean;
  }>(`select id, name, subscription_status, plan_ends_at, is_active from restaurants where id = $1`, [
    input.restaurantId,
  ]);
  if (!row) throw new AuthError('Restaurant not found.', 404);

  if (input.status === 'cancelled' && input.confirm !== true) {
    throw new AuthError('Cancelling a subscription needs confirmation.', 400);
  }

  if (input.status === 'active') {
    const expired = row.plan_ends_at && new Date(row.plan_ends_at).getTime() <= Date.now();
    const months = input.extendMonths ?? 0;
    if (months !== 0 && (months < 1 || months > 36)) {
      throw new AuthError('Extension must be between 1 and 36 months.', 400);
    }
    if (expired && months === 0) {
      throw new AuthError(
        'This plan has expired — choose how many months to extend it by when reactivating.',
        400,
      );
    }
    const newEndsAt =
      months > 0
        ? new Date(
            Math.max(new Date(row.plan_ends_at ?? 0).getTime(), Date.now()) + months * 30 * 86400_000,
          ).toISOString()
        : row.plan_ends_at;
    await db.query(
      `update restaurants
          set subscription_status = 'active', is_active = true,
              suspended_reason = null, cancelled_at = null, cancelled_reason = null,
              plan_ends_at = $2, updated_at = now()
        where id = $1`,
      [row.id, newEndsAt],
    );
    return { status: 'active' as const, planEndsAt: newEndsAt };
  }

  if (input.status === 'suspended') {
    await db.query(
      `update restaurants
          set subscription_status = 'suspended', suspended_reason = $2, updated_at = now()
        where id = $1`,
      [row.id, input.reason?.trim() || null],
    );
    return { status: 'suspended' as const, planEndsAt: row.plan_ends_at };
  }

  await db.query(
    `update restaurants
        set subscription_status = 'cancelled', cancelled_at = now(),
            cancelled_reason = $2, updated_at = now()
      where id = $1`,
    [row.id, input.reason?.trim() || null],
  );
  return { status: 'cancelled' as const, planEndsAt: row.plan_ends_at };
}

/** Sets a new plan end date. A past date expires the plan immediately. */
export async function extendPlan(restaurantId: string, planEndsAt: string) {
  const row = await db.one<{ id: string }>(`select id from restaurants where id = $1`, [restaurantId]);
  if (!row) throw new AuthError('Restaurant not found.', 404);
  await db.query(`update restaurants set plan_ends_at = $2, updated_at = now() where id = $1`, [
    restaurantId,
    planEndsAt,
  ]);
  return { planEndsAt };
}
