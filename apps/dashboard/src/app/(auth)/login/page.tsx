'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const router = useRouter();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    const r = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (r.ok) router.push('/dashboard');
    else {
      const data = (await r.json()) as { error?: string };
      setError(data.error ?? 'Login failed');
      setPending(false);
    }
  }

  return (
    <div className="mx-auto mt-32 max-w-sm">
      <h1 className="text-2xl font-bold">Đăng nhập</h1>
      <form onSubmit={submit} className="mt-8 space-y-3">
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="email@công-ty.vn"
          className="w-full rounded border border-ink/20 px-3 py-2"
          required
        />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Mật khẩu"
          className="w-full rounded border border-ink/20 px-3 py-2"
          required
        />
        {error && <p className="text-sm text-accent">{error}</p>}
        <button
          disabled={pending}
          className="w-full rounded bg-ink py-2 text-paper hover:bg-ink/90 disabled:opacity-50"
        >
          {pending ? 'Đang đăng nhập…' : 'Đăng nhập'}
        </button>
      </form>
    </div>
  );
}
