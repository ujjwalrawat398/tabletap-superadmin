import 'server-only';
import { db } from '@/server/db';
import { createStaffAccount, AuthError } from '@/server/auth';
import { hashPassword } from '@/lib/password';
import { newTableCode, newSessionToken, sha256 } from '@/lib/crypto';
import { effectiveStatus } from '@/server/subscription';

/**
 * Demo section — Spice Route Kitchen IS the demo restaurant.
 *
 * There is no separate "Demo Restaurant" row and no real/paying
 * restaurant in production yet: the Super Admin's Demo section uses the
 * existing Spice Route Kitchen (slug 'spice-route', fixed id
 * 11111111-1111-4111-8111-111111111111) so Ujjwal can show the full
 * ordering flow to restaurants from his phone.
 *
 * Every function here resolves the restaurant by SLUG ONLY. If the slug
 * is missing, nothing is created or wiped anywhere else — a reset can
 * never touch another restaurant, because the id it wipes always comes
 * from `where slug = 'spice-route'`.
 *
 * All of this runs behind requireSuperAdmin() (super-admin session
 * revalidated + same-origin check in the route). There is no demo
 * surface in the main app.
 */

// Same demo logins the main app seeds (scripts/seed-staff.mjs). The
// panel shows them so Ujjwal can sign in during a demo; they are
// test-only accounts on a demo restaurant, never a real client login.
export const DEMO_RESTAURANT_SLUG = 'spice-route';
export const DEMO_RESTAURANT_ID = '11111111-1111-4111-8111-111111111111';
export const DEMO_PASSWORD = 'Demo@1234';
export const DEMO_STAFF = [
  { email: 'admin@spiceroute.test', role: 'admin' as const, name: 'Ananya (Owner)' },
  { email: 'waiter@spiceroute.test', role: 'waiter' as const, name: 'Ravi (Waiter)' },
  { email: 'kitchen@spiceroute.test', role: 'kitchen' as const, name: 'Chef Imran' },
];

/** Public main-app URL used for the demo guest link. Override locally with NEXT_PUBLIC_MAIN_APP_URL. */
export const DEMO_MAIN_APP_URL =
  process.env.NEXT_PUBLIC_MAIN_APP_URL ?? 'https://tabletap-pilot.vercel.app';

export type DemoInfo = {
  restaurantId: string;
  name: string;
  slug: string;
  status: string;
  approvalStatus: string;
  staffCount: number;
  tableCount: number;
  orderCount: number;
  guestLink: string | null;
  tableCode: string | null;
  staff: { email: string; role: string; name: string; password: string }[];
};

const DEMO_CATEGORIES = [
  { id: '22222222-2222-4222-8222-0000000000d1', name: 'Starters', description: 'Crisp, hot, shareable', emoji: '🥗', sortOrder: 1 },
  { id: '22222222-2222-4222-8222-0000000000d2', name: 'Main Course', description: 'Curries and biryanis', emoji: '🍛', sortOrder: 2 },
  { id: '22222222-2222-4222-8222-0000000000d3', name: 'Drinks', description: 'Coolers and chai', emoji: '🥤', sortOrder: 3 },
];

const DEMO_ITEMS: { categoryId: string; name: string; description: string; price: number; isVeg: boolean; spiceLevel: number; prepMinutes: number; sortOrder: number }[] = [
  { categoryId: DEMO_CATEGORIES[0].id, name: 'Paneer Tikka', description: 'Cottage cheese cubes marinated in yoghurt and spices', price: 280, isVeg: true, spiceLevel: 1, prepMinutes: 15, sortOrder: 1 },
  { categoryId: DEMO_CATEGORIES[0].id, name: 'Chicken Malai Tikka', description: 'Creamy chicken skewers, mildly spiced', price: 340, isVeg: false, spiceLevel: 1, prepMinutes: 18, sortOrder: 2 },
  { categoryId: DEMO_CATEGORIES[0].id, name: 'Veg Spring Rolls', description: 'Six crisp rolls with sweet chilli dip', price: 210, isVeg: true, spiceLevel: 0, prepMinutes: 12, sortOrder: 3 },
  { categoryId: DEMO_CATEGORIES[1].id, name: 'Butter Chicken', description: 'House special, tomato and butter gravy', price: 420, isVeg: false, spiceLevel: 1, prepMinutes: 20, sortOrder: 1 },
  { categoryId: DEMO_CATEGORIES[1].id, name: 'Dal Makhani', description: 'Slow cooked overnight with white butter', price: 280, isVeg: true, spiceLevel: 1, prepMinutes: 15, sortOrder: 2 },
  { categoryId: DEMO_CATEGORIES[1].id, name: 'Hyderabadi Chicken Biryani', description: 'Dum biryani with mirchi ka salan', price: 390, isVeg: false, spiceLevel: 2, prepMinutes: 25, sortOrder: 3 },
  { categoryId: DEMO_CATEGORIES[2].id, name: 'Masala Chai', description: 'Strong Assam tea with ginger and cardamom', price: 60, isVeg: true, spiceLevel: 0, prepMinutes: 6, sortOrder: 1 },
  { categoryId: DEMO_CATEGORIES[2].id, name: 'Sweet Lassi', description: 'Thick curd, saffron and pistachio', price: 110, isVeg: true, spiceLevel: 0, prepMinutes: 5, sortOrder: 2 },
  { categoryId: DEMO_CATEGORIES[2].id, name: 'Fresh Lime Soda', description: 'Sweet or salted, with mint', price: 90, isVeg: true, spiceLevel: 0, prepMinutes: 4, sortOrder: 3 },
];

const DEMO_TABLES = [
  { number: 1, label: 'Table 1', seats: 4, zone: 'Indoor' },
  { number: 2, label: 'Table 2', seats: 4, zone: 'Indoor' },
  { number: 3, label: 'Table 3', seats: 6, zone: 'Terrace' },
];

/** Everything a visit creates — wiped by Reset demo, scoped to one restaurant id. */
const DEMO_WIPE = [
  'game_answers',
  'game_players',
  'game_rounds',
  'game_scores',
  'reviews',
  'feedback',
  'waiter_calls',
  'cart_items',
  'carts',
  'order_items',
  'orders',
  'audit_log',
  // NOTE: rate_limits is deliberately NOT wiped — its keys are global
  // (login/signup throttles) with no restaurant_id, so clearing it would
  // reset other restaurants' login throttles too.
  'push_subscriptions',
  'table_session_devices',
  'table_sessions',
  'table_otps',
  'staff_password_requests',
];

async function findDemoRestaurant() {
  return db.one<{ id: string }>(`select id from restaurants where slug = $1`, [
    DEMO_RESTAURANT_SLUG,
  ]);
}

async function seedMenuAndTables(restaurantId: string) {
  for (const c of DEMO_CATEGORIES) {
    await db.query(
      `insert into menu_categories (id, restaurant_id, name, description, emoji, sort_order)
       values ($1,$2,$3,$4,$5,$6)
       on conflict (id) do update set restaurant_id = excluded.restaurant_id`,
      [c.id, restaurantId, c.name, c.description, c.emoji, c.sortOrder],
    );
  }
  for (const item of DEMO_ITEMS) {
    await db.query(
      `insert into menu_items (restaurant_id, category_id, name, description, price,
                                is_available, is_veg, spice_level, prep_minutes, sort_order)
       values ($1,$2,$3,$4,$5,true,$6,$7,$8,$9)`,
      [
        restaurantId,
        item.categoryId,
        item.name,
        item.description,
        item.price,
        item.isVeg,
        item.spiceLevel,
        item.prepMinutes,
        item.sortOrder,
      ],
    );
  }
  const existing = await db.query<{ number: number }>(
    `select number from tables where restaurant_id = $1`,
    [restaurantId],
  );
  const have = new Set(existing.map((t) => t.number));
  for (const t of DEMO_TABLES) {
    if (have.has(t.number)) continue;
    await db.query(
      `insert into tables (restaurant_id, number, label, seats, zone, table_code, is_active)
       values ($1,$2,$3,$4,$5,$6,true)`,
      [restaurantId, t.number, t.label, t.seats, t.zone, newTableCode()],
    );
  }
}

async function ensureDemoStaff(restaurantId: string) {
  for (const account of DEMO_STAFF) {
    const existing = await db.one<{ id: string }>(
      `select id from staff_profiles where lower(email) = lower($1)`,
      [account.email],
    );
    if (existing) {
      // Make sure the known demo password still works after a reset.
      await db.query(
        `insert into staff_credentials (user_id, password_hash) values ($1,$2)
         on conflict (user_id) do update set password_hash = excluded.password_hash`,
        [existing.id, await hashPassword(DEMO_PASSWORD)],
      );
      continue;
    }
    try {
      await createStaffAccount({
        restaurantId,
        email: account.email,
        password: DEMO_PASSWORD,
        fullName: account.name,
        role: account.role,
      });
    } catch (err) {
      // Two taps at once: the other request wins.
      if (err instanceof Error && /already exists|duplicate key/i.test(err.message)) continue;
      throw err;
    }
  }
}

export async function getDemoInfo(): Promise<DemoInfo | null> {
  const row = await db.one<any>(
    `select r.*,
            (select count(*)::int from staff_profiles s where s.restaurant_id = r.id) as staff_count,
            (select count(*)::int from tables t where t.restaurant_id = r.id) as table_count,
            (select count(*)::int from orders o where o.restaurant_id = r.id) as order_count
       from restaurants r where r.slug = $1`,
    [DEMO_RESTAURANT_SLUG],
  );
  if (!row) return null;
  const table = await db.one<{ table_code: string }>(
    `select table_code from tables where restaurant_id = $1 and is_active order by number limit 1`,
    [row.id],
  );
  return {
    restaurantId: row.id,
    name: row.name,
    slug: row.slug,
    status: effectiveStatus(row),
    approvalStatus: row.approval_status,
    staffCount: row.staff_count,
    tableCount: row.table_count,
    orderCount: row.order_count,
    guestLink: table ? `${DEMO_MAIN_APP_URL}/t/${table.table_code}` : null,
    tableCode: table?.table_code ?? null,
    staff: DEMO_STAFF.map((s) => ({ ...s, password: DEMO_PASSWORD })),
  };
}

/**
 * "Start demo": makes sure Spice Route exists (creating it with its fixed
 * id if it was ever deleted), is approved + active with a live plan, and
 * has its sample menu, tables and staff logins. Idempotent — running it
 * twice changes nothing the second time.
 */
export async function ensureDemoSeeded(): Promise<DemoInfo> {
  let restaurant = await findDemoRestaurant();
  if (!restaurant) {
    const created = await db.one<{ id: string }>(
      `insert into restaurants (id, name, slug, accent_color, currency, timezone,
                                phone, address, subscription_status, approval_status,
                                plan_started_at, plan_ends_at, is_active)
       values ($1,'Spice Route Kitchen','spice-route','#e85d2a','INR','Asia/Kolkata',
               '+91 98765 43210','12 Fatehabad Road, Tajganj, Agra 282001',
               'active','approved', now(), now() + interval '12 months', true)
       returning id`,
      [DEMO_RESTAURANT_ID],
    );
    restaurant = created;
  } else {
    await db.query(
      `update restaurants
          set approval_status = 'approved', subscription_status = 'active', is_active = true,
              plan_started_at = coalesce(plan_started_at, now()),
              plan_ends_at = case when plan_ends_at is null or plan_ends_at <= now()
                                  then now() + interval '12 months' else plan_ends_at end,
              updated_at = now()
        where id = $1`,
      [restaurant.id],
    );
  }
  if (!restaurant) throw new AuthError('Could not set up the demo restaurant.', 500);

  const categories = await db.one<{ n: number }>(
    `select count(*)::int as n from menu_categories where restaurant_id = $1`,
    [restaurant.id],
  );
  if (!categories || categories.n === 0) {
    await seedMenuAndTables(restaurant.id);
  } else {
    // Menu exists: only top up missing tables, never wipe a working menu.
    const existing = await db.query<{ number: number }>(
      `select number from tables where restaurant_id = $1`,
      [restaurant.id],
    );
    const have = new Set(existing.map((t) => t.number));
    for (const t of DEMO_TABLES) {
      if (have.has(t.number)) continue;
      await db.query(
        `insert into tables (restaurant_id, number, label, seats, zone, table_code, is_active)
         values ($1,$2,$3,$4,$5,$6,true)`,
        [restaurant.id, t.number, t.label, t.seats, t.zone, newTableCode()],
      );
    }
  }
  await ensureDemoStaff(restaurant.id);

  const info = await getDemoInfo();
  if (!info) throw new AuthError('Could not set up the demo restaurant.', 500);
  return info;
}

/**
 * "Sign in demo resto": mint a one-time demo sign-in link for the super
 * admin. Resolves the demo restaurant by slug ONLY and requires it to be
 * approved + active; the token is bound to the demo admin login
 * (admin@spiceroute.test) and lives for 60 seconds. Only the SHA-256
 * hash is stored — the raw token is in the returned URL and nowhere else.
 * The main app consumes it at GET /staff/demo-login and re-checks the
 * slug, so the link can never open any other restaurant.
 */
export async function createDemoLoginToken(): Promise<{
  url: string;
  expiresAt: string;
  restaurantId: string;
  staffEmail: string;
}> {
  const restaurant = await db.one<{
    id: string;
    is_active: boolean;
    subscription_status: 'active' | 'suspended' | 'cancelled';
    approval_status: 'pending' | 'approved' | 'rejected';
    plan_ends_at: string | null;
  }>(
    `select id, is_active, subscription_status, approval_status, plan_ends_at
       from restaurants where slug = $1`,
    [DEMO_RESTAURANT_SLUG],
  );
  if (!restaurant) throw new AuthError('Demo restaurant not found. Press Start demo first.', 404);
  if (effectiveStatus(restaurant) !== 'active') {
    throw new AuthError('Demo restaurant is not active.', 403);
  }
  const staff = await db.one<{ email: string }>(
    `select email from staff_profiles
      where restaurant_id = $1 and lower(email) = lower($2) and role = 'admin' and is_active`,
    [restaurant.id, DEMO_STAFF[0].email],
  );
  if (!staff) throw new AuthError('Demo admin login not found. Press Start demo first.', 404);

  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  await db.query(
    `insert into demo_login_tokens (token_hash, restaurant_id, staff_email, expires_at)
     values ($1,$2,$3,$4)`,
    [sha256(token), restaurant.id, staff.email, expiresAt],
  );
  return {
    url: `${DEMO_MAIN_APP_URL}/staff/demo-login?token=${token}`,
    expiresAt,
    restaurantId: restaurant.id,
    staffEmail: staff.email,
  };
}

/**
 * "Reset demo": wipes ONLY Spice Route's orders/sessions and reseeds its
 * menu + tables. The restaurant id is resolved from slug 'spice-route'
 * and every delete is `where restaurant_id = $1` — no other restaurant
 * is ever named in a delete here.
 */
export async function resetDemo(): Promise<DemoInfo> {
  const restaurant = await findDemoRestaurant();
  if (!restaurant) throw new AuthError('Demo restaurant not found.', 404);
  const id = restaurant.id;

  for (const table of DEMO_WIPE) {
    await db.query(`delete from ${table} where restaurant_id = $1`, [id]);
  }
  await db.query(`delete from menu_items where restaurant_id = $1`, [id]);
  await db.query(`delete from menu_categories where restaurant_id = $1`, [id]);
  await db.query(`delete from tables where restaurant_id = $1`, [id]);

  await seedMenuAndTables(id);
  await ensureDemoStaff(id);

  const info = await getDemoInfo();
  if (!info) throw new AuthError('Could not reset the demo restaurant.', 500);
  return info;
}
