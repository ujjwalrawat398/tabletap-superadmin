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
  approval_status: 'pending' | 'approved' | 'rejected';
  plan_started_at: string | null;
  plan_ends_at: string | null;
  suspended_reason: string | null;
  cancelled_reason: string | null;
  created_at: string;
  staff_count: number;
  table_count: number;
  order_count: number;
  status: 'active' | 'suspended' | 'cancelled' | 'expired' | 'pending';
};

type DemoInfo = {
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

const STATUS_STYLE: Record<RestaurantRow['status'], string> = {
  active: 'badge badge-active',
  suspended: 'badge badge-suspended',
  cancelled: 'badge badge-cancelled',
  expired: 'badge badge-expired',
  pending: 'badge badge-pending',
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

  // Demo section (Spice Route Kitchen is the demo restaurant)
  const [demo, setDemo] = React.useState<DemoInfo | null>(null);
  const [demoBusy, setDemoBusy] = React.useState(false);
  const [demoError, setDemoError] = React.useState<string | null>(null);
  const [demoLoginBusy, setDemoLoginBusy] = React.useState(false);

  // per-row action state
  const [arming, setArming] = React.useState<{ id: string; action: 'suspended' | 'cancelled' } | null>(null);
  const [rejecting, setRejecting] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState('');
  // Per-restaurant inputs (keyed by restaurant id): one shared value made
  // every row's date/month box mirror the others.
  const [extendMonths, setExtendMonths] = React.useState<Record<string, string>>({});
  const [extendDate, setExtendDate] = React.useState<Record<string, string>>({});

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
    try {
      const data = await api.get<{ demo: DemoInfo }>('/api/superadmin/demo');
      setDemo(data.demo);
      setDemoError(null);
    } catch {
      // Demo restaurant not set up yet — the Demo section offers Start demo.
      setDemo(null);
    }
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  async function refresh(msg?: string) {
    setArming(null);
    setRejecting(null);
    setReason('');
    if (msg) setNotice(msg);
    await load();
  }

  async function approve(restaurantId: string) {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await api.post('/api/superadmin/approve', { restaurantId });
      await refresh('Signup approved — 12-month plan started, the owner can now sign in.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not approve the signup');
    } finally {
      setBusy(false);
    }
  }

  async function reject(restaurantId: string) {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      await api.post('/api/superadmin/reject', { restaurantId });
      await refresh('Signup rejected — the request and its logins were removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reject the signup');
    } finally {
      setBusy(false);
    }
  }

  async function demoAction(action: 'demo-start' | 'demo-reset') {
    setDemoBusy(true);
    setDemoError(null);
    setNotice(null);
    try {
      const data = await api.post<{ demo: DemoInfo }>(`/api/superadmin/${action}`, {});
      setDemo(data.demo);
      setNotice(
        action === 'demo-start'
          ? 'Demo is ready — Spice Route Kitchen is seeded with its menu, tables and staff logins.'
          : 'Demo reset — Spice Route orders and sessions wiped, menu and tables reseeded. Other restaurants untouched.',
      );
      await load();
    } catch (err) {
      setDemoError(err instanceof Error ? err.message : 'Demo action failed');
    } finally {
      setDemoBusy(false);
    }
  }

  async function demoLogin() {
    setDemoLoginBusy(true);
    setDemoError(null);
    try {
      const data = await api.post<{ url: string }>('/api/superadmin/demo-login', {});
      window.open(data.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setDemoError(err instanceof Error ? err.message : 'Could not open the demo restaurant');
    } finally {
      setDemoLoginBusy(false);
    }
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
      if (status === 'active') {
        // forget this row's months choice: a later suspension must start
        // from the 12-month default, not the last-used value
        setExtendMonths((prev) => {
          const next = { ...prev };
          delete next[restaurantId];
          return next;
        });
      }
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
    const picked = extendDate[restaurantId];
    if (!picked) {
      setError('Pick a new plan end date first.');
      return;
    }
    setBusy(true);
    try {
      await api.post('/api/superadmin/extend', {
        restaurantId,
        planEndsAt: new Date(picked + 'T23:59:59').toISOString(),
      });
      setExtendDate((prev) => {
        const next = { ...prev };
        delete next[restaurantId];
        return next;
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

      {/* Demo — Spice Route Kitchen IS the demo restaurant (not a real client). */}
      <section className="card">
        <h2>Demo — show the full flow to a restaurant</h2>
        <p className="muted small">
          Spice Route Kitchen is the demo restaurant. Start demo makes sure it has its sample
          menu, tables and staff logins; Reset demo wipes only Spice Route&apos;s orders and
          sessions and reseeds it — every other restaurant is untouched.
        </p>
        <div className="gap mt">
          <button type="button" className="btn btn-sm" disabled={demoBusy} onClick={() => demoAction('demo-start')}>
            {demoBusy ? 'Working…' : 'Start demo'}
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={demoBusy || !demo}
            onClick={() => demoAction('demo-reset')}
          >
            Reset demo
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={demoBusy || demoLoginBusy || !demo}
            onClick={demoLogin}
          >
            {demoLoginBusy ? 'Opening…' : 'Sign in demo resto'}
          </button>
        </div>
        <p className="muted small mt">
          Sign in demo resto opens Spice Route admin — no password needed. Link works once, for 60
          seconds.
        </p>
        {demoError ? <p className="error mt">{demoError}</p> : null}
        {demo ? (
          <div className="mt">
            <p className="small">
              <strong>{demo.name}</strong> · {demo.staffCount} staff · {demo.tableCount} tables ·{' '}
              {demo.orderCount} orders · {demo.status}
            </p>
            {demo.guestLink ? (
              <p className="small mt">
                Guest link:{' '}
                <a href={demo.guestLink} target="_blank" rel="noreferrer">
                  {demo.guestLink}
                </a>
              </p>
            ) : (
              <p className="small mt muted">No active table yet — press Start demo.</p>
            )}
            <p className="small mt">Demo staff logins (password for all three is shown so you can sign in during a demo):</p>
            <ul className="small">
              {demo.staff.map((s) => (
                <li key={s.email}>
                  {s.role} — {s.email} / <code>{s.password}</code>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="muted small mt">Demo not set up yet — press Start demo.</p>
        )}
      </section>

      {rows.some((r) => r.approval_status === 'pending') ? (
        <section className="card">
          <h2>Signup requests waiting for approval</h2>
          <p className="muted small">
            These restaurants signed up themselves. They cannot sign in or serve guests until you
            approve them. Approving starts a 12-month plan; rejecting removes the request and its
            logins.
          </p>
          <div className="stack mt">
            {rows
              .filter((r) => r.approval_status === 'pending')
              .map((r) => (
                <div key={r.id} className="row" style={{ alignItems: 'flex-start' }}>
                  <div>
                    <strong>{r.name}</strong>
                    <p className="muted small">
                      {r.slug}
                      {r.phone ? ` · ${r.phone}` : ''}
                      {r.address ? ` · ${r.address}` : ''}
                    </p>
                  </div>
                  <div className="gap">
                    <button type="button" className="btn btn-sm" disabled={busy} onClick={() => approve(r.id)}>
                      Approve
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={busy}
                      onClick={() => setRejecting(r.id)}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
          </div>
          {rejecting ? (
            <div className="warnbox mt">
              <p style={{ fontWeight: 700 }}>
                Reject this signup? The restaurant request and its owner login will be removed
                permanently.
              </p>
              <div className="gap mt">
                <button type="button" className="btn btn-sm btn-destructive" disabled={busy} onClick={() => reject(rejecting)}>
                  Yes, reject it
                </button>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setRejecting(null)}>
                  Keep it
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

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
              <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                {r.slug === 'spice-route' ? <span className="badge badge-demo">DEMO</span> : null}
                <span className={STATUS_STYLE[r.status]}>{r.status.toUpperCase()}</span>
              </span>
            </div>

            <div className="gap mt">
              {r.approval_status === 'pending' ? (
                <>
                  <button type="button" className="btn btn-sm" disabled={busy} onClick={() => approve(r.id)}>
                    Approve
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={busy}
                    onClick={() => setRejecting(r.id)}
                  >
                    Reject
                  </button>
                </>
              ) : r.status === 'active' ? (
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
                      value={extendMonths[r.id] ?? '12'}
                      onChange={(e) =>
                        setExtendMonths((prev) => ({ ...prev, [r.id]: e.target.value }))
                      }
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
                      setStatus(r.id, 'active', { extendMonths: Number(extendMonths[r.id] ?? '12') || 0 })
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
              {r.approval_status === 'pending' ? null : (
                <>
                  <label className="label" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    New end date
                    <input
                      type="date"
                      value={extendDate[r.id] ?? ''}
                      onChange={(e) =>
                        setExtendDate((prev) => ({ ...prev, [r.id]: e.target.value }))
                      }
                      className="input input-sm"
                    />
                  </label>
                  <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => extend(r.id)}>
                    Set end date
                  </button>
                </>
              )}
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
      // reset the form: without this the next "Add restaurant" would resubmit
      // the first restaurant's details (and its owner password would linger
      // in the box), and the button would stay stuck on "Adding…"
      setName('');
      setSlug('');
      setPhone('');
      setAddress('');
      setOwnerName('');
      setOwnerEmail('');
      setOwnerPassword('');
      setPlanMonths('12');
      setBusy(false);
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
