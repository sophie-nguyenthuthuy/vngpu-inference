import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { getSession } from '@/lib/session';

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  if (!session.userId) redirect('/login');

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 w-56 border-r border-ink/10 p-6">
        <Link href="/dashboard" className="text-xl font-bold">
          vngpu
        </Link>
        <nav className="mt-10 flex flex-col gap-2 text-sm">
          <Link href="/dashboard">Overview</Link>
          <Link href="/dashboard/keys">API Keys</Link>
          <Link href="/dashboard/usage">Usage</Link>
          <Link href="/dashboard/invoices">Invoices</Link>
          <Link href="/dashboard/settings">Settings</Link>
        </nav>
        <p className="absolute bottom-6 text-xs text-ink/60">{session.email}</p>
      </aside>
      <main className="ml-56 p-10">{children}</main>
    </div>
  );
}
