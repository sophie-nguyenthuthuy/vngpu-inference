/**
 * Iron-session config. Sessions are encrypted cookies — no Redis dependency
 * for the dashboard, which keeps the dashboard available even when our cache
 * is having a bad day.
 */
import { getIronSession, type SessionOptions } from 'iron-session';
import { cookies } from 'next/headers';

export interface SessionData {
  userId?: string;
  tenantId?: string;
  email?: string;
  role?: 'owner' | 'member';
}

const opts: SessionOptions = {
  cookieName: 'vngpu_session',
  password: process.env.NEXTAUTH_SECRET ?? '',
  cookieOptions: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 7, // 7d
  },
};

export async function getSession() {
  if (!opts.password || opts.password.length < 32) {
    throw new Error('NEXTAUTH_SECRET must be ≥ 32 chars');
  }
  return getIronSession<SessionData>(cookies(), opts);
}
