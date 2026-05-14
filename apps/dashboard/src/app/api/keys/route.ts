/**
 * POST /api/keys — create a new API key.
 *
 * The plaintext is returned exactly once, here. The DB stores only argon2id.
 */
import { NextResponse } from 'next/server';
import { hash as argonHash } from '@node-rs/argon2';
import { randomBytes } from 'node:crypto';
import { getDb, apiKeys, auditLog } from '@vngpu/db';
import { pulid } from '@vngpu/db/ulid';
import { getSession } from '@/lib/session';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const session = await getSession();
  if (!session.userId) {
    return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  }
  const body = (await req.json()) as { name?: string };
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 64) : '';
  if (!name) return NextResponse.json({ error: 'name required' }, { status: 400 });

  // Argon2id params chosen for ~30ms on a modern x86_64 server.
  // memoryCost is in KiB.
  const plaintext = `vng_live_${randomBytes(24).toString('base64url')}`;
  const prefix = plaintext.slice(0, 16);
  const hash = await argonHash(plaintext, {
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  });

  const db = getDb();
  const keyId = pulid('key');
  await db.insert(apiKeys).values({
    id: keyId,
    tenantId: session.tenantId!,
    name,
    prefix,
    hash,
  });
  await db.insert(auditLog).values({
    id: pulid('aud'),
    tenantId: session.tenantId!,
    userId: session.userId,
    action: 'api_key.create',
    target: keyId,
    metadata: { name, prefix },
  });

  return NextResponse.json({ plaintext, prefix });
}
