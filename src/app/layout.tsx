import type { Metadata } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const sans = Plus_Jakarta_Sans({ variable: '--font-sans-face', subsets: ['latin'] });

export const metadata: Metadata = {
  title: { default: 'Vinnora', template: '%s · Vinnora' },
  description: 'The five-element CRM for Indian businesses: Sales, Service, Marketing, Manufacturing and Commerce.',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en-IN" className={`${sans.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
