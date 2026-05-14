import Link from 'next/link';

export default function HomePage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-4xl font-bold tracking-tight">
        vngpu — <span className="text-accent">Edge GPU</span> AI Inference cho Việt Nam
      </h1>
      <p className="mt-4 text-lg text-ink/70">
        Hạ tầng H100/L40S đặt tại VNPT (Hà Nội) và Viettel (TP.HCM). TTFT p50 ≤ 80 ms cho voice
        agent realtime. API tương thích OpenAI. Thanh toán per-token bằng VND.
      </p>
      <div className="mt-10 flex gap-4">
        <Link
          href="/signup"
          className="rounded-md bg-ink px-5 py-3 text-paper hover:bg-ink/90"
        >
          Bắt đầu — 500.000đ credit free
        </Link>
        <Link href="/login" className="rounded-md border border-ink px-5 py-3 hover:bg-ink/5">
          Đăng nhập
        </Link>
      </div>
      <section className="mt-16 grid grid-cols-1 gap-8 sm:grid-cols-3">
        <Stat label="TTFT p50" value="80 ms" />
        <Stat label="Throughput / H100" value="3.500 tok/s" />
        <Stat label="Uptime SLO" value="99.9 %" />
      </section>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-ink/10 p-6">
      <p className="text-sm uppercase tracking-wider text-ink/60">{label}</p>
      <p className="mt-2 text-3xl font-bold">{value}</p>
    </div>
  );
}
