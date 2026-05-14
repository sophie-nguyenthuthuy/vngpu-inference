'use client';

import { useState } from 'react';

export function CreateKeyButton() {
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const r = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = (await r.json()) as { plaintext?: string; error?: string };
      if (data.plaintext) setCreated(data.plaintext);
    } finally {
      setCreating(false);
    }
  }

  if (created) {
    return (
      <div className="rounded border border-amber-400 bg-amber-50 p-4">
        <p className="text-sm">
          <strong>Lưu key này ngay.</strong> Sau khi đóng dialog, key sẽ không hiển thị lại.
        </p>
        <code className="mt-2 block break-all rounded bg-ink p-3 font-mono text-xs text-paper">
          {created}
        </code>
        <button
          onClick={() => {
            setCreated(null);
            window.location.reload();
          }}
          className="mt-3 rounded border border-ink px-3 py-1 text-sm"
        >
          Đã lưu — quay lại
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="flex gap-2">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Tên (vd: production-bot)"
        className="rounded border border-ink/20 px-3 py-2 text-sm"
        required
      />
      <button
        disabled={creating}
        className="rounded bg-ink px-4 py-2 text-sm text-paper hover:bg-ink/90 disabled:opacity-50"
      >
        {creating ? 'Đang tạo…' : 'Tạo key'}
      </button>
    </form>
  );
}
