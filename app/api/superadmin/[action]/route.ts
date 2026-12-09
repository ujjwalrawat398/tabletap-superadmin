import 'server-only';
import { NextResponse } from 'next/server';
import { assertSameOrigin, handleApiError, jsonError, parseBody } from '@/server/api';
import { auditLog } from '@/server/auth';
import { requireSuperAdmin } from '@/server/superadmin';
import {
  createRestaurant,
  extendPlan,
  getRestaurantForSuperAdmin,
  listRestaurants,
  setRestaurantStatus,
} from '@/server/repos/superadmin';
import {
  createRestaurantSchema,
  extendPlanSchema,
  setRestaurantStatusSchema,
  uuidSchema,
} from '@/lib/validation';
import { passwordProblem } from '@/lib/password';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/superadmin/[action] — list | restaurant */
export async function GET(req: Request, props: { params: Promise<{ action: string }> }) {
  const { action } = await props.params;
  try {
    const admin = await requireSuperAdmin();
    const url = new URL(req.url);

    switch (action) {
      case 'list':
        return NextResponse.json({
          ok: true,
          data: { restaurants: await listRestaurants(), admin },
        });

      case 'restaurant': {
        const id = uuidSchema.parse(url.searchParams.get('id'));
        const restaurant = await getRestaurantForSuperAdmin(id);
        if (!restaurant) return jsonError('Restaurant not found.', 404);
        return NextResponse.json({ ok: true, data: { restaurant } });
      }

      default:
        return jsonError('Unknown action', 404);
    }
  } catch (err) {
    return handleApiError(err);
  }
}

/** POST /api/superadmin/[action] — create | set-status | extend */
export async function POST(req: Request, props: { params: Promise<{ action: string }> }) {
  const { action } = await props.params;
  try {
    assertSameOrigin(req);
    const admin = await requireSuperAdmin();

    switch (action) {
      case 'create': {
        const body = await parseBody(req, createRestaurantSchema);
        const problem = passwordProblem(body.ownerPassword);
        if (problem) return jsonError(problem, 400);
        const created = await createRestaurant(body);
        await auditLog({
          restaurantId: created.restaurantId,
          actorId: admin.id,
          actorEmail: admin.email,
          action: 'superadmin.restaurant.create',
          entity: 'restaurants',
          entityId: created.restaurantId,
          meta: { ownerEmail: body.ownerEmail, planMonths: body.planMonths },
        });
        return NextResponse.json({ ok: true, data: created });
      }

      case 'set-status': {
        const body = await parseBody(req, setRestaurantStatusSchema);
        const before = await getRestaurantForSuperAdmin(body.restaurantId);
        if (!before) return jsonError('Restaurant not found.', 404);
        const out = await setRestaurantStatus(body);
        await auditLog({
          restaurantId: body.restaurantId,
          actorId: admin.id,
          actorEmail: admin.email,
          action: `superadmin.restaurant.${body.status}`,
          entity: 'restaurants',
          entityId: body.restaurantId,
          meta: { from: before.status, to: body.status, reason: body.reason ?? null },
        });
        return NextResponse.json({ ok: true, data: out });
      }

      case 'extend': {
        const body = await parseBody(req, extendPlanSchema);
        const out = await extendPlan(body.restaurantId, body.planEndsAt);
        await auditLog({
          restaurantId: body.restaurantId,
          actorId: admin.id,
          actorEmail: admin.email,
          action: 'superadmin.restaurant.extend',
          entity: 'restaurants',
          entityId: body.restaurantId,
          meta: { planEndsAt: body.planEndsAt },
        });
        return NextResponse.json({ ok: true, data: out });
      }

      default:
        return jsonError('Unknown action', 404);
    }
  } catch (err) {
    return handleApiError(err);
  }
}
