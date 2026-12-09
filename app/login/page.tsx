import { redirect } from 'next/navigation';
import { getSuperAdmin } from '@/server/superadmin';
import { SuperAdminLoginForm } from '@/components/superadmin/SuperAdminLoginForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Super Admin sign in · TableTap', robots: { index: false, follow: false } };

export default async function SuperAdminLoginPage() {
  const admin = await getSuperAdmin();
  if (admin) redirect('/');
  return (
    <main className="center">
      <h1>TableTap Super Admin</h1>
      <p className="muted mt">Owner sign-in — manage restaurants, plans and cancellations.</p>
      <div className="card mt-lg">
        <SuperAdminLoginForm />
      </div>
    </main>
  );
}
