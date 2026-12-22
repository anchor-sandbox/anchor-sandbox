import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Nav } from '@/components/Nav';
import './globals.css';

export const metadata: Metadata = {
  title: 'AnchorSandbox',
  description:
    'A fake SEP anchor for Stellar wallet developers: runs locally, settles on testnet, misbehaves on purpose and grades how your wallet copes.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-gray-50 text-gray-900 antialiased">
        <p
          className="bg-amber-100 px-4 py-1.5 text-center text-sm font-medium text-amber-900"
          data-testid="notice"
        >
          Sandbox, no real money. Stellar testnet, unaudited.
        </p>
        <Nav />
        {children}
      </body>
    </html>
  );
}
