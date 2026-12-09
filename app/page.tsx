import { redirect } from 'next/navigation';
import { getSuperAdmin } from '@/server/superadmin';
import { SuperAdminPanel } from '@/components/superadmin/SuperAdminPanel';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Super Admin · TableTap', robots: { index: false, follow: false } };

export default async function SuperAdminPage() {
  const admin = await getSuperAdmin();
  if (!admin) redirect('/login');
  return <SuperAdminPanel admin={admin} />;
}
