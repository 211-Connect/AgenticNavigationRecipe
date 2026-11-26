import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import '@copilotkit/react-core/v2/styles.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'V2 care plan demo',
  description: 'A conversation that ends with a care plan, on the Connect211 V2 Search API.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
