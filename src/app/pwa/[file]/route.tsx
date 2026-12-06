import { ImageResponse } from 'next/og';

const SIZES: Record<string, { size: number; maskable: boolean }> = {
  'icon-180.png': { size: 180, maskable: false },
  'icon-192.png': { size: 192, maskable: false },
  'icon-512.png': { size: 512, maskable: false },
  'maskable-512.png': { size: 512, maskable: true },
};

export function generateStaticParams() {
  return Object.keys(SIZES).map((file) => ({ file }));
}

/** App icons: a "V" on the Fire gradient. Maskable icons keep the mark inside the safe zone. */
export async function GET(_req: Request, ctx: RouteContext<'/pwa/[file]'>) {
  const { file } = await ctx.params;
  const spec = SIZES[file];
  if (!spec) return new Response('Not found', { status: 404 });
  const { size, maskable } = spec;
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(135deg, #8C1C13 0%, #E4572E 55%, #F7A23B 100%)',
          borderRadius: maskable ? 0 : size * 0.22,
          color: 'white',
          fontSize: size * (maskable ? 0.42 : 0.58),
          fontWeight: 800,
          fontFamily: 'sans-serif',
        }}
      >
        V
      </div>
    ),
    { width: size, height: size },
  );
}
