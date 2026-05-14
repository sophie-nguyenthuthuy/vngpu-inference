import { sql } from 'drizzle-orm';
import { getDb, tenants } from '@vngpu/db';
import { eq } from 'drizzle-orm';
import { getSession } from '@/lib/session';

function formatVnd(amount: bigint | number): string {
  const n = typeof amount === 'bigint' ? Number(amount) : amount;
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(n);
}

export default async function OverviewPage() {
  const session = await getSession();
  const tenantId = session.tenantId!;
  const db = getDb();

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const usage = await db.execute<{
    in_tokens: string;
    out_tokens: string;
    cost: string;
    req: string;
  }>(sql`
    SELECT
      coalesce(sum(input_tokens), 0)::text  AS in_tokens,
      coalesce(sum(output_tokens), 0)::text AS out_tokens,
      coalesce(sum(cost_vnd), 0)::text      AS cost,
      coalesce(count(*), 0)::text           AS req
    FROM usage_events
    WHERE tenant_id = ${tenantId}
      AND created_at >= date_trunc('month', now())
  `);

  const u = usage[0] ?? { in_tokens: '0', out_tokens: '0', cost: '0', req: '0' };

  return (
    <div>
      <h1 className="text-2xl font-bold">Overview</h1>
      <p className="mt-1 text-sm text-ink/60">Số liệu tháng này.</p>

      <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-4">
        <Card label="Credit còn lại" value={formatVnd(tenant?.creditBalanceVnd ?? 0n)} />
        <Card label="Chi phí tháng này" value={formatVnd(BigInt(u.cost))} />
        <Card label="Tokens (in + out)" value={`${u.in_tokens} + ${u.out_tokens}`} />
        <Card label="Requests" value={u.req} />
      </div>
    </div>
  );
}

function Card({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-ink/10 p-5">
      <p className="text-xs uppercase tracking-wider text-ink/60">{label}</p>
      <p className="mt-2 text-2xl font-bold tabular-nums">{value}</p>
    </div>
  );
}
