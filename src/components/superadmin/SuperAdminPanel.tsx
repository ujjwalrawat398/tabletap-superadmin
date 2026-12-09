'use client';

import * as React from 'react';
import { api } from '@/lib/api-client';

type RestaurantRow = {
  id: string;
  name: string;
  slug: string;
  phone: string | null;
  address: string | null;
  subscription_status: 'active' | 'suspended' | 'cancelled';
  plan_started_at: string | null;
  plan_ends_at: string | null;
  suspended_reason: string | null;
  cancelled_reason: string | null;
  created_at: string;
  staff_count: number;
  table_count: number;
  order_count: number;
  status: 'active' | 'suspended' | 'cancelled' | 'expired';
};

const STATUS_STYLE: Record<RestaurantRow['status'], string> = {
  active: 'badge badge-active',
  suspended: 'badge badge-suspended',
  cancelled: 'badge badge-cancelled',
  expired: 'badge badge-expired',
};

function fmtDate(iso: string | null) {
  if (!iso) return 'No expiry set';
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function SuperAdminPanel({ admin }: { admin: { email: string; full_name: string } }) {
  const [rows, setRows] = React.useState<RestaurantRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [showCreate, setShowCreate] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  // per-row action state
  const [arming, setArming] = React.useState<{ id: string; action: 'suspended' | 'cancelled' } | null>(null);
  const [reason, setReason] = React.useState('');
  const [extendMonths, setExtendMonths] = React.useState('12');
  const [extendDate, setExtendDate] = React.useState('');

  const load = React.useCallback(async () => {
    try {
      const data = await api.get<{ restaurants: RestaurantRow[] }>('/api/superadmin/list');
      setRows(data.restaurants);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load restaurants');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  async function refresh(msg?: string) {
    setArming(null);
    setReason('');
    if (msg) setNotice(msg);
    await load();
  }

  async function setStatus(
    restaurantId: string,
    status: 'active' | 'suspended' | 'cancelled',
    opts: { confirm?: boolean; extendMonths?: number; reason?: string } = {},
  ) {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await api.post('/api/superadmin/set-status', { restaurantId, status, ...opts });
      await refresh(
        status === 'cancelled'
          ? 'Subscription cancelled — that restaurant is now fully blocked.'
          : status === 'suspended'
            ? 'Restaurant suspended — guests and staff are blocked until reactivation.'
            : 'Restaurant reactivated.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update the subscription');
    } finally {
      setBusy(false);
    }
  }

  async function extend(restaurantId: string) {
    if (!extendDate) {
      setError('Pick a new plan end date first.');
      return;
    }
    setBusy(true);
    try {
      await api.post('/api/superadmin/extend', {
        restaurantId,
        planEndsAt: new Date(extendDate + 'T23:59:59').toISOString(),
      });
      await refresh('Plan end date updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not extend the plan');
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await api.post('/api/superadmin/logout', {});
    window.location.href = '/login';
  }

  if (loading) return <p className="muted" style={{ padding: 16 }}>Loading restaurants…</p>;

  return (
    <div className="container stack">
      <header className="row">
        <div>
          <h1>Super Admin — Restaurants</h1>
          <p className="muted">
            Signed in as {admin.full_name} ({admin.email}). One deploy, every restaurant separate.
          </p>
        </div>
        <div className="gap">
          <button type="button" className="btn" onClick={() => setShowCreate((v) => !v)}>
            {showCreate ? 'Close form' : '+ Add restaurant'}
          </button>
          <button type="button" className="btn btn-outline" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>

      {notice ? <p className="notice">{notice}</p> : null}
      {error ? <p className="error">{error}</p> : null}

      {showCreate ? <CreateRestaurantForm onDone={() => refresh('Restaurant added — the owner can now sign in.')} onCancel={() => setShowCreate(false)} /> : null}

      <p className="muted">
        {rows.length} restaurant{rows.length === 1 ? '' : 's'} ·{' '}
        {rows.filter((r) => r.status === 'active').length} active ·{' '}
        {rows.filter((r) => r.status !== 'active').length} not active
      </p>

      <div className="stack">
        {rows.map((r) => (
          <section key={r.id} className="card">
            <div className="row" style={{ alignItems: 'flex-start' }}>
              <div>
                <h2>{r.name}</h2>
                <p className="muted small">
                  {r.slug} · {r.staff_count} staff · {r.table_count} tables · {r.order_count} orders
                  {r.phone ? ` · ${r.phone}` : ''}
                </p>
                <p className="muted small mt">
                  Plan ends: <strong style={{ color: 'var(--text)' }}>{fmtDate(r.plan_ends_at)}</strong>
                  {r.status === 'cancelled' && r.cancelled_reason ? ` · Cancelled: ${r.cancelled_reason}` : ''}
                  {r.status === 'suspended' && r.suspended_reason ? ` · Suspended: ${r.suspended_reason}` : ''}
                </p>
              </div>
              <span className={STATUS_STYLE[r.status]}>{r.status.toUpperCase()}</span>
            </div>

            <div className="gap mt">
              {r.status === 'active' ? (
                <>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={busy}
                    onClick={() => {
                      setArming({ id: r.id, action: 'suspended' });
                      setReason('');
                    }}
                  >
                    Suspend
                  </button>
                  <button
                    type="button"
                    className="btn btn-destructive btn-sm"
                    disabled={busy}
                    onClick={() => {
                      setArming({ id: r.id, action: 'cancelled' });
                      setReason('');
                    }}
                  >
                    Cancel subscription
                  </button>
                </>
              ) : (
                <>
                  <label className="label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    Extend by
                    <input
                      type="number"
                      min={1}
                      max={36}
                      value={extendMonths}
                      onChange={(e) => setExtendMonths(e.target.value)}
                      className="input input-sm"
                      style={{ width: 64 }}
                    />
                    mo
                  </label>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    onClick={() =>
                      setStatus(r.id, 'active', { extendMonths: Number(extendMonths) || 0 })
                    }
                  >
                    Reactivate
                  </button>
                  {r.status !== 'cancelled' ? (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={busy}
                      onClick={() => {
                        setArming({ id: r.id, action: 'cancelled' });
                        setReason('');
                      }}
                    >
                      Cancel subscription
                    </button>
                  ) : null}
                </>
              )}
              <label className="label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                New end date
                <input
                  type="date"
                  value={extendDate}
                  onChange={(e) => setExtendDate(e.target.value)}
                  className="input input-sm"
                />
              </label>
              <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => extend(r.id)}>
                Set end date
              </button>
            </div>

            {arming?.id === r.id ? (
              <div className="warnbox">
                <p style={{ fontWeight: 700 }}>
                  {arming.action === 'cancelled'
                    ? 'Cancel this subscription? Everything for this restaurant stops immediately — guest menu, staff logins and admin.'
                    : 'Suspend this restaurant? Guests and staff are blocked until you reactivate it.'}
                </p>
                <input
                  className="input"
                  placeholder="Reason (shown to you in the list, optional)"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <div className="gap mt">
                  <button
                    type="button"
                    className={`btn btn-sm ${arming.action === 'cancelled' ? 'btn-destructive' : ''}`}
                    disabled={busy}
                    onClick={() =>
                      setStatus(r.id, arming.action, {
                        confirm: arming.action === 'cancelled' ? true : undefined,
                        reason: reason || undefined,
                      })
                    }
                  >
                    Yes, {arming.action === 'cancelled' ? 'cancel it' : 'suspend it'}
                  </button>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setArming(null)}>
                    Keep as is
                  </button>
                </div>
              </div>
            ) : null}
          </section>
        ))}
        {rows.length === 0 ? (
          <p className="card muted">No restaurants yet — add the first one above.</p>
        ) : null}
      </div>
    </div>
  );
}

function CreateRestaurantForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [name, setName] = React.useState('');
  const [slug, setSlug] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [ownerName, setOwnerName] = React.useState('');
  const [ownerEmail, setOwnerEmail] = React.useState('');
  const [ownerPassword, setOwnerPassword] = React.useState('');
  const [planMonths, setPlanMonths] = React.useState('12');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function slugify(v: string) {
    return v
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/superadmin/create', {
        name,
        slug: slug || slugify(name),
        phone: phone || undefined,
        address: address || undefined,
        ownerName,
        ownerEmail,
        ownerPassword,
        planMonths: Number(planMonths),
      });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the restaurant');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="card stack">
      <h2>Add a restaurant</h2>
      <p className="muted small">
        This creates the restaurant (active, 1-year plan by default) and its owner admin login. The
        owner then adds tables, menu and staff from their own admin panel.
      </p>
      <div className="grid2">
        <div>
          <label className="label" htmlFor="sa-name">Restaurant name</label>
          <input
            id="sa-name"
            required
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (!slug) setSlug(slugify(e.target.value));
            }}
            className="input"
            placeholder="Cafe Aroma"
          />
        </div>
        <div>
          <label className="label" htmlFor="sa-slug">URL name (slug)</label>
          <input
            id="sa-slug"
            required
            value={slug}
            onChange={(e) => setSlug(slugify(e.target.value))}
            className="input"
            placeholder="cafe-aroma"
          />
        </div>
        <div>
          <label className="label" htmlFor="sa-phone">Phone</label>
          <input id="sa-phone" value={phone} onChange={(e) => setPhone(e.target.value)} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="sa-plan">Plan (months)</label>
          <input
            id="sa-plan"
            type="number"
            min={0}
            max={36}
            value={planMonths}
            onChange={(e) => setPlanMonths(e.target.value)}
            className="input"
          />
        </div>
        <div style={{ gridColumn: '1 / -1' }}>
          <label className="label" htmlFor="sa-address">Address</label>
          <input id="sa-address" value={address} onChange={(e) => setAddress(e.target.value)} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="sa-owner">Owner name</label>
          <input id="sa-owner" required value={ownerName} onChange={(e) => setOwnerName(e.target.value)} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="sa-owner-email">Owner email (login)</label>
          <input
            id="sa-owner-email"
            type="email"
            required
            value={ownerEmail}
            onChange={(e) => setOwnerEmail(e.target.value)}
            className="input"
            placeholder="owner@cafe.com"
          />
        </div>
        <div style={{ gridColumn: '1 / -1' }}>
          <label className="label" htmlFor="sa-owner-pw">Owner password (min 8 chars, letters + numbers)</label>
          <input
            id="sa-owner-pw"
            type="password"
            required
            minLength={8}
            value={ownerPassword}
            onChange={(e) => setOwnerPassword(e.target.value)}
            className="input"
            autoComplete="new-password"
          />
        </div>
      </div>
      {error ? <p className="error">{error}</p> : null}
      <div className="gap">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Adding…' : 'Add restaurant'}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
