import type { MetadataRoute } from 'next';

/** Install Vinnora CRM on a phone's home screen (Android, iOS) or as a desktop app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Vinnora CRM',
    short_name: 'Vinnora',
    description: 'Enquiries, follow-ups, GST quotations and WhatsApp for Indian businesses.',
    start_url: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#8C1C13',
    icons: [
      { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/pwa/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: "Today's follow-ups", url: '/app/crm/today' },
      { name: 'Quick add lead', url: '/app/crm/quick' },
      { name: 'Share a quote', url: '/app/crm/share' },
    ],
  };
}
