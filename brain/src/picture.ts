/**
 * Pictures of web pages for the cards the PC shows while VEGAS reads (brief 0050). The brain fetches them, so the PC never
 * asks a strange site, and the Pi serves them at `/show/<code>`, from memory only. This is the one place where the brain
 * goes to an address that a web page chose, so the address is not trusted: https on port 443 by name, IPv4 only, and the
 * connection goes to the very IP that was checked (a name looked up twice could answer differently the second time).
 */
import { randomBytes } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { RequestOptions } from 'node:https';
import { BlockList, isIP } from 'node:net';

const TIMEOUT_MS = 3000;
const MAX_BYTES = 1024 * 1024;
/** 94 KB can be 23000 x 23000 points, which take the window on the PC 2.4 GB to draw. A phone's photo has 12 million. */
const MAX_POINTS = 16_000_000;
const TRIES = 2;
const KEEP = 12;
const KEEP_MS = 10 * 60_000;

/** Everything that is not the public internet: this machine, the home, Tailscale (100.64/10), documentation, multicast, reserved. */
const INSIDE = new BlockList();
for (const net of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4']) {
  const [ip, bits] = net.split('/') as [string, string];
  INSIDE.addSubnet(ip, Number(bits), 'ipv4');
}
/** May the brain connect to this address? Never IPv6: it has too many ways to write an address of the home. */
export const publicIp = (ip: string): boolean => isIP(ip) === 4 && !INSIDE.check(ip, 'ipv4');

/** The address of a picture that may be asked for, else null. `URL` writes "127.1" and "0x7f000001" as 127.0.0.1. */
export function pictureUrl(address: string): URL | null {
  if (!URL.canParse(address)) return null;
  const u = new URL(address);
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && !isIP(u.hostname.replace(/^\[|\]$/g, '')) ? u : null;
}

/** JPEG, PNG or WebP by its first bytes: what the site says it is does not count. */
export function pictureType(b: Buffer): string | null {
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null;
}

/**
 * Width times height, from the head of a file that `pictureType` knows; null when it does not say so where it should. Strict:
 * what a browser might read in another way is no picture here.
 */
export function points(b: Buffer): number | null {
  const at = (i: number) => b[i] ?? 0;
  const area = (w: number, h: number) => w * h || null;
  if (b[0] === 0x89) return b.length >= 24 && b.toString('latin1', 12, 16) === 'IHDR' ? area(b.readUInt32BE(16), b.readUInt32BE(20)) : null;
  if (b[0] === 0xff) {
    // from marker to marker, over what they hold (a small picture inside EXIF too), to the frame's own
    for (let i = 2; i + 9 <= b.length && b[i] === 0xff; ) {
      const m = at(i + 1);
      if (m === 0xff) i++; // filling
      else if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return area(b.readUInt16BE(i + 7), b.readUInt16BE(i + 5));
      else if (m < 0xc0 || (m >= 0xd0 && m <= 0xda)) return null; // the picture itself, or its end, before any frame
      else i += 2 + Math.max(2, b.readUInt16BE(i + 2));
    }
    return null;
  }
  if (b.length < 30) return null;
  switch (b.toString('latin1', 12, 16)) {
    case 'VP8X': return area(b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1);
    case 'VP8 ': return b.readUIntBE(23, 3) === 0x9d012a ? area(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff) : null;
    case 'VP8L': return at(20) === 0x2f ? area((b.readUInt32LE(21) & 0x3fff) + 1, ((b.readUInt32LE(21) >>> 14) & 0x3fff) + 1) : null;
    default: return null;
  }
}

export interface Picture {
  type: string;
  body: Buffer;
}
export interface PictureDeps {
  /** Never the address: it says what the owner asked about. */
  log?: (msg: string) => void;
  now?: () => number;
  /** For tests. */
  timeoutMs?: number;
  resolve?: (host: string, options: { all: true; family: 4 }, done: (e: Error | null, found: { address: string }[]) => void) => void;
  request?: (url: URL, options: RequestOptions, answer: (res: IncomingMessage) => void) => ClientRequest;
}

export class Pictures {
  private readonly kept = new Map<string, Picture & { until: number }>();
  constructor(private readonly d: PictureDeps = {}) {}
  private readonly now = () => (this.d.now ?? Date.now)();

  /** The first of the first two addresses that gives a picture, as its path on the Pi (`/show/<code>`); null when none does. Never throws. */
  async fetch(urls: string[]): Promise<string | null> {
    for (const address of urls.slice(0, TRIES)) {
      try {
        return this.keep(await this.get(address));
      } catch (e) {
        this.d.log?.(`[picture] refused: ${e instanceof Refused ? e.message : ((e as NodeJS.ErrnoException).code ?? 'failed')}`);
      }
    }
    return null;
  }

  /** The picture of `/show/<code>`, until 10 minutes or 12 newer ones have gone by. */
  read(code: string): Picture | null {
    const p = this.kept.get(code);
    return p && p.until > this.now() ? p : null;
  }

  private keep(p: Picture): string {
    const code = randomBytes(16).toString('base64url');
    this.kept.set(code, { ...p, until: this.now() + KEEP_MS });
    for (const [old, { until }] of this.kept) if (this.kept.size > KEEP || until <= this.now()) this.kept.delete(old); // oldest first
    return `/show/${code}`;
  }

  private get(address: string): Promise<Picture> {
    const url = pictureUrl(address);
    if (!url) return Promise.reject(new Refused('address'));
    return new Promise((resolve, reject) => {
      const lookup: RequestOptions['lookup'] = (host, _options, done) => {
        (this.d.resolve ?? dnsLookup)(host, { all: true, family: 4 }, (e, found) => {
          if (e) return done(e, '', 4);
          // one address inside is enough: an honest site has none
          if (!found.length || !found.every((f) => publicIp(f.address))) return done(new Refused('not on the public internet'), '', 4);
          done(null, found[0]!.address, 4);
        });
      };
      const req = (this.d.request ?? httpsRequest)(
        url,
        { agent: false, family: 4, lookup, signal: AbortSignal.timeout(this.d.timeoutMs ?? TIMEOUT_MS), headers: { 'user-agent': 'Mozilla/5.0', accept: 'image/webp,image/png,image/jpeg' } },
        (res) => {
          const stop = (why: string) => {
            reject(new Refused(why));
            req.destroy();
          };
          if (res.statusCode !== 200) return stop(`status ${res.statusCode}`); // a redirect too: its target would need the same checks
          const parts: Buffer[] = [];
          let size = 0;
          res.on('error', reject);
          res.on('data', (part: Buffer) => {
            size += part.length;
            if (size > MAX_BYTES) return stop('too big');
            parts.push(part);
          });
          res.on('end', () => {
            const body = Buffer.concat(parts);
            const type = pictureType(body);
            const area = type && points(body);
            if (type && area && area <= MAX_POINTS) resolve({ type, body });
            else stop(area ? 'too many points' : 'not a JPEG, PNG or WebP');
          });
        },
      );
      req.on('error', reject);
      req.end();
    });
  }
}

class Refused extends Error {}
