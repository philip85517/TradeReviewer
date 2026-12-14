import { beforeEach, expect, it, vi } from 'vitest';

const request = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock('next/headers', () => ({ headers: async () => request.headers }));
import { generateMetadata } from './layout';

beforeEach(() => { request.headers = new Headers(); });
it.each([
 ['127.0.0.1:3398', undefined, 'http://127.0.0.1:3398'],
 ['127.0.0.2:3398', undefined, 'http://127.0.0.2:3398'],
 ['[::1]:3398', undefined, 'http://[::1]:3398'],
 ['localhost:3398', undefined, 'http://localhost:3398'],
 ['localhost.example.com', undefined, 'https://localhost.example.com'],
 ['127.example.com', undefined, 'https://127.example.com'],
 ['example.com', undefined, 'https://example.com'],
 ['127.0.0.1:3398', 'https', 'https://127.0.0.1:3398'],
 ['example.com', 'http', 'http://example.com'],
] as const)('generates metadata for host %s and forwarded protocol %s', async (host, protocol, base) => {
 request.headers.set('host', host);
 if (protocol) request.headers.set('x-forwarded-proto', protocol);
 const metadata = await generateMetadata();
 expect(metadata.metadataBase && new URL(metadata.metadataBase).origin).toBe(base);
 expect(metadata.title).toBe('TradeReview — 历史交易复盘');
 expect(metadata.icons).toEqual({ icon: '/favicon.svg', shortcut: '/favicon.svg' });
 expect(metadata.openGraph?.images).toEqual([{ url: `${base}/og.png`, width: 1731, height: 909 }]);
});
it('honors the forwarded host', async () => {
 request.headers.set('host', 'example.com'); request.headers.set('x-forwarded-host', '127.0.0.1:3398');
 const metadataBase = (await generateMetadata()).metadataBase;
 expect(metadataBase && new URL(metadataBase).origin).toBe('http://127.0.0.1:3398');
});
