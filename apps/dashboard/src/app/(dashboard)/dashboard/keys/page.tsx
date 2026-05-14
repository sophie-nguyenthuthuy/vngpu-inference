import { eq, desc } from 'drizzle-orm';
import { getDb, apiKeys } from '@vngpu/db';
import { getSession } from '@/lib/session';
import { CreateKeyButton } from '@/components/CreateKeyButton';
import { RevokeKeyButton } from '@/components/RevokeKeyButton';

export const dynamic = 'force-dynamic';

export default async function KeysPage() {
  const session = await getSession();
  const db = getDb();
  const keys = await db
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.tenantId, session.tenantId!))
    .orderBy(desc(apiKeys.createdAt));

  return (
    <div>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">API Keys</h1>
        <CreateKeyButton />
      </div>
      <table className="mt-8 w-full text-sm">
        <thead className="text-left text-xs uppercase tracking-wider text-ink/60">
          <tr>
            <th className="py-2">Name</th>
            <th>Prefix</th>
            <th>Region</th>
            <th>Status</th>
            <th>Created</th>
            <th>Last used</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k.id} className="border-t border-ink/5">
              <td className="py-3">{k.name}</td>
              <td className="font-mono text-xs">{k.prefix}…</td>
              <td>{k.pinRegion ?? '— any —'}</td>
              <td>
                <span
                  className={
                    k.status === 'active' ? 'text-emerald-600' : 'text-ink/50 line-through'
                  }
                >
                  {k.status}
                </span>
              </td>
              <td>{new Date(k.createdAt).toLocaleDateString('vi-VN')}</td>
              <td>{k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString('vi-VN') : '—'}</td>
              <td className="text-right">
                {k.status === 'active' && <RevokeKeyButton id={k.id} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
