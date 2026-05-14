import './globals.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'vngpu — Edge GPU Inference VN',
  description: 'Per-token Vietnamese AI inference on GPU clusters in VNPT and Viettel IDCs.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi">
      <body>{children}</body>
    </html>
  );
}
