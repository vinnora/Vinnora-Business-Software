/**
 * Calls to addresses that customers type in (webhooks, SMS gateways, company websites). Only public
 * hosts are reached: the name is looked up once, every address it has must be public, and the connection
 * goes to the address that was checked, so a name can't point elsewhere a moment later. Redirects are not
 * followed; the caller decides, and a new address is checked the same way. Server-only.
 */
import { lookup } from 'node:dns';
import * as http from 'node:http';
import * as https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const inside = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) inside.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]] as const) inside.addSubnet(net, bits, 'ipv6');

/** An address on this machine, a private network, or a cloud provider's own services. */
export function privateAddress(ip: string): boolean {
  const kind = isIP(ip);
  return !kind || inside.check(ip, kind === 6 ? 'ipv6' : 'ipv4');
}

export class UnsafeAddress extends Error {
  constructor() {
    super('The address must be a public website, not a local or private network');
  }
}

/** Looks the name up and hands over only addresses that were checked. */
const publicLookup: LookupFunction = (host, options, done) =>
  lookup(host, { ...options, all: true }, (e, list) => {
    if (e) return done(e, '', 0);
    if (!list.length || list.some((a) => privateAddress(a.address))) return done(new UnsafeAddress(), '', 0);
    return options.all ? (done as (e: null, l: typeof list) => void)(null, list) : done(null, list[0].address, list[0].family);
  });

export interface SafeInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  /** The rest of the answer is left unread. */
  maxBytes?: number;
}

export function safeFetch(url: string | URL, init: SafeInit = {}): Promise<Response> {
  const u = new URL(url);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return Promise.reject(new UnsafeAddress());
  // A bare IP address is never looked up, so it is checked here.
  if (isIP(host) && privateAddress(host)) return Promise.reject(new UnsafeAddress());
  const max = init.maxBytes ?? 1_000_000;
  return new Promise((resolve, reject) => {
    const req = (u.protocol === 'https:' ? https : http).request(
      u,
      { method: init.method ?? 'GET', headers: { ...init.headers, ...(init.body !== undefined ? { 'Content-Length': String(Buffer.byteLength(init.body)) } : {}) }, lookup: publicLookup, signal: AbortSignal.timeout(init.timeoutMs ?? 10_000) },
      (res) => {
        const parts: Buffer[] = [];
        let size = 0;
        const end = () => {
          const status = res.statusCode ?? 0;
          const headers = new Headers();
          for (const [k, v] of Object.entries(res.headers)) for (const x of [v ?? []].flat()) headers.append(k, x);
          const empty = status === 204 || status === 205 || status === 304;
          resolve(new Response(empty ? null : Buffer.concat(parts), { status: status >= 200 && status <= 599 ? status : 502, statusText: res.statusMessage, headers }));
        };
        res.on('data', (d: Buffer) => {
          if (size >= max) return;
          parts.push(d.subarray(0, max - size));
          size += d.length;
          if (size >= max) {
            end();
            res.destroy();
          }
        });
        res.on('end', end);
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(init.body);
  });
}
