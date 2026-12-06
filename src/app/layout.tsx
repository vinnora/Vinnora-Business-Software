import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';

const sans = Plus_Jakarta_Sans({ variable: '--font-sans-face', subsets: ['latin'] });

export const metadata: Metadata = {
  title: { default: 'Vinnora', template: '%s · Vinnora' },
  description: 'Vinnora CRM: enquiries, deals, GST quotations, invoices and after-sales service for Indian businesses.',
  applicationName: 'Vinnora CRM',
  appleWebApp: { capable: true, title: 'Vinnora', statusBarStyle: 'black-translucent' },
  icons: { apple: '/pwa/icon-180.png' },
};

export const viewport: Viewport = { themeColor: '#8C1C13', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en-IN" className={`${sans.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
