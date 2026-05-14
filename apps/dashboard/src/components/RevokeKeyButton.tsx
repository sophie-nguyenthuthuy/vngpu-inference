'use client';

export function RevokeKeyButton({ id }: { id: string }) {
  async function revoke() {
    if (!confirm('Revoke key này? Tất cả request đang dùng sẽ bị từ chối trong vòng 5 phút.')) {
      return;
    }
    await fetch(`/api/keys/${id}`, { method: 'DELETE' });
    window.location.reload();
  }
  return (
    <button onClick={revoke} className="text-xs text-accent hover:underline">
      Revoke
    </button>
  );
}
