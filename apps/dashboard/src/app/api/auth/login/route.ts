import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { verify as argonVerify } from '@node-rs/argon2';
import { getDb, users } from '@vngpu/db';
import { getSession } from '@/lib/session';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const body = (await req.json()) as { email?: string; password?: string };
  if (!body.email || !body.password) {
    return NextResponse.json({ error: 'email and password required' }, { status: 400 });
  }
  const db = getDb();
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, body.email))
    .limit(1);

  // Constant time-ish behaviour: always run a verify so we don't leak
  // whether the email exists via response time.
  const stored =
    user?.passwordHash ??
    // Dummy argon2 hash so a non-existent user still costs an argon verify.
    '$argon2id$v=19$m=19456,t=2,p=1$YWJjZGVmZ2hpamtsbW5vcA$U6jPDqlqIfO0EYsAlPlbz5lApBfvLN/qxzpV2VEcF/E';
  let ok = false;
  try {
    ok = await argonVerify(stored, body.password);
  } catch {
    ok = false;
  }
  if (!user || !ok) {
    return NextResponse.json({ error: 'invalid credentials' }, { status: 401 });
  }
  const session = await getSession();
  session.userId = user.id;
  session.tenantId = user.tenantId;
  session.email = user.email;
  session.role = user.role;
  await session.save();
  return NextResponse.json({ ok: true });
}
