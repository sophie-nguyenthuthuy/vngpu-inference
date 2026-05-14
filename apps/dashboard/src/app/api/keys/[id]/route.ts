import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { getDb, apiKeys, auditLog } from '@vngpu/db';
import { pulid } from '@vngpu/db/ulid';
import { getSession } from '@/lib/session';

export const runtime = 'nodejs';

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session.userId) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });

  const db = getDb();
  const updated = await db
    .update(apiKeys)
    .set({ status: 'revoked', revokedAt: new Date() })
    .where(and(eq(apiKeys.id, params.id), eq(apiKeys.tenantId, session.tenantId!)))
    .returning({ id: apiKeys.id });

  if (updated.length === 0) {
    return NextResponse.json({ error: 'not found' }, { status: 404 });
  }
  await db.insert(auditLog).values({
    id: pulid('aud'),
    tenantId: session.tenantId!,
    userId: session.userId,
    action: 'api_key.revoke',
    target: params.id,
  });
  return NextResponse.json({ revoked: true });
}
