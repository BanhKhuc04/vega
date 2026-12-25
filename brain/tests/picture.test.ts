import { readFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { Pictures, pictureType, pictureUrl, points, publicIp } from '../src/picture';
import type { PictureDeps } from '../src/picture';
import { Store } from '../src/store';
import { voiceServer } from '../src/voice';

/** The heads of pictures, as far as their size. */
const u16 = (n: number) => [n >> 8, n & 255];
const png = (w: number, h: number) => {
  const b = Buffer.alloc(33);
  b.write('\x89PNG\r\n\x1a\n\0\0\0\rIHDR', 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};
const frame = (w: number, h: number, kind = 0xc0) => [0xff, kind, 0, 11, 8, ...u16(h), ...u16(w), 1, 1, 0x11, 0];
/** EXIF first, with a small picture of its own inside. */
const jpeg = (w: number, h: number, kind?: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe1, ...u16(17), 0xff, 0xd8, ...frame(8, 8), 0xff, ...frame(w, h, kind)]);
const webp = (kind: string, at: number, data: number[]) => {
  const b = Buffer.alloc(40);
  b.write(`RIFF\x20\0\0\0WEBP${kind}`, 'latin1');
  b.set(data, at);
  return b;
};
const JPEG = jpeg(640, 480);
const PNG = png(640, 480);
const WEBP = webp('VP8 ', 23, [0x9d, 0x01, 0x2a, 0x80, 0x02, 0xe0, 0x01]);

/** A site on this machine, reached as if the name had led there: the checks of picture.ts run first, on what `names` says. */
const asked: { path: string; headers: Record<string, unknown> }[] = [];
const site = createServer((req, res) => {
  asked.push({ path: req.url!, headers: req.headers });
  const send = (body: Buffer | string, type = 'image/jpeg', status = 200, more = {}) => res.writeHead(status, { 'content-type': type, ...more }).end(body);
  switch (req.url) {
    case '/a.jpg': return send(JPEG);
    case '/a.png': return send(PNG, 'image/png');
    case '/a.webp': return send(WEBP, 'image/webp');
    case '/bomb.png': return send(png(23000, 23000), 'image/png');
    case '/moved': return send('', 'image/jpeg', 302, { location: 'https://site.example/a.jpg' });
    case '/a.svg': return send('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>', 'image/svg+xml');
    case '/page-as.jpg': return send('<html><script>1</script></html>', 'image/jpeg');
    case '/a.gif': return send('GIF89a......', 'image/gif');
    case '/big.jpg': // no Content-Length, and it would never end
      res.writeHead(200, { 'content-type': 'image/jpeg' });
      res.write(JPEG);
      return void (function more() {
        if (!res.destroyed) res.write(Buffer.alloc(64 * 1024), () => setImmediate(more));
      })();
    case '/slow.jpg': return void res.writeHead(200, { 'content-type': 'image/jpeg' }).write(JPEG);
    default: return send('gone', 'text/plain', 404);
  }
});
let port = 0;
beforeAll(() => new Promise<void>((r) => site.listen(0, '127.0.0.1', () => ((port = (site.address() as AddressInfo).port), r()))));
afterAll(() => {
  site.closeAllConnections();
  site.close();
});

const NAMES: Record<string, string[]> = { 'site.example': ['93.184.216.34'] };
const looked: string[] = [];
const pictures = (more: PictureDeps & { names?: Record<string, string[]> } = {}) =>
  new Pictures({
    resolve: (host, _o, done) => {
      looked.push(host);
      const ips = { ...NAMES, ...more.names }[host];
      done(ips ? null : Object.assign(new Error('no such name'), { code: 'ENOTFOUND' }), (ips ?? []).map((address) => ({ address })));
    },
    request: (url, o, answer) =>
      httpRequest({ ...o, protocol: 'http:', hostname: url.hostname, port, path: url.pathname, lookup: (h, x, done) => o.lookup!(h, x, (e) => (e ? done(e, '', 4) : done(null, '127.0.0.1', 4))) }, answer),
    ...more,
  });

describe('picture.ts (brief 0050 §3)', () => {
  it('keeps a JPEG, PNG or WebP and gives its path on the Pi; the site learns nothing about the owner', async () => {
    const p = pictures();
    for (const [path, type, body] of [['a.jpg', 'image/jpeg', JPEG], ['a.png', 'image/png', PNG], ['a.webp', 'image/webp', WEBP]] as const) {
      const at = await p.fetch([`https://site.example/${path}`]);
      expect(at).toMatch(/^\/show\/[\w-]{22}$/); // as the contract's sources[].image
      expect(p.read(at!.slice(6))).toMatchObject({ type, body });
    }
    expect(Object.keys(asked.at(-1)!.headers).sort()).toEqual(['accept', 'connection', 'host', 'user-agent']);
  });

  it('an address that is not https by name on port 443 is not even looked up', async () => {
    looked.length = 0;
    for (const bad of [
      'http://site.example/a.jpg', 'https://site.example:8443/a.jpg', 'https://me:pw@site.example/a.jpg', 'https://me@site.example/a.jpg', 'ftp://site.example/a.jpg', 'file:///etc/passwd',
      'data:image/png;base64,AAAA', '//site.example/a.jpg', '/a.jpg', '',
      'https://127.0.0.1/a.jpg', 'https://127.1/a.jpg', 'https://2130706433/a.jpg', 'https://0x7f000001/a.jpg', 'https://0177.0.0.1/a.jpg', 'https://93.184.216.34/a.jpg',
      'https://[::1]/a.jpg', 'https://[::ffff:127.0.0.1]/a.jpg', 'https://[fd7a:115c:a1e0::1]/a.jpg',
    ]) {
      expect(pictureUrl(bad), bad).toBeNull();
      expect(await pictures().fetch([bad]), bad).toBeNull();
    }
    expect(looked).toEqual([]);
  });

  it('a name that leads inside the home, to Tailscale or to this machine is refused, also when only one of its addresses does', async () => {
    const before = asked.length;
    const inside = ['127.0.0.1', '127.8.8.8', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.10', '169.254.169.254', '100.64.0.1', '100.127.255.254', '192.0.2.1', '198.18.0.1', '224.0.0.1', '239.255.255.250', '255.255.255.255',
      '::1', '::', 'fe80::1', 'fd7a:115c:a1e0::1', 'ff02::1', '::ffff:192.168.1.10', '::ffff:c0a8:10a', '64:ff9b::c0a8:10a', '2002:c0a8:10a::1', '2606:4700::1'];
    for (const ip of inside) {
      expect(publicIp(ip), ip).toBe(false);
      expect(await pictures({ names: { 'trap.example': [ip] } }).fetch(['https://trap.example/a.jpg']), ip).toBeNull();
      expect(await pictures({ names: { 'trap.example': ['93.184.216.34', ip] } }).fetch(['https://trap.example/a.jpg']), ip).toBeNull();
    }
    for (const ip of ['93.184.216.34', '100.63.255.255', '100.128.0.1', '172.15.0.1', '172.32.0.1', '192.167.1.1', '223.255.255.255']) expect(publicIp(ip), ip).toBe(true);
    expect(asked.length).toBe(before); // nothing was connected to
  });

  it('connects to the address it checked: the name is looked up once', async () => {
    looked.length = 0;
    expect(await pictures().fetch(['https://site.example/a.jpg'])).not.toBeNull();
    expect(looked).toEqual(['site.example']);
  });

  it('a redirect, an SVG, a GIF, a page that says it is a JPEG, a missing one: refused, whatever the header says', async () => {
    const before = asked.length;
    for (const path of ['moved', 'a.svg', 'a.gif', 'page-as.jpg', 'gone.jpg']) expect(await pictures().fetch([`https://site.example/${path}`]), path).toBeNull();
    expect(asked.slice(before).map((a) => a.path)).toEqual(['/moved', '/a.svg', '/a.gif', '/page-as.jpg', '/gone.jpg']); // the redirect was not followed
    expect(pictureType(Buffer.alloc(0))).toBeNull();
  });

  it('stops at 1 MB, counted as it comes, and at the time limit', async () => {
    const said: string[] = [];
    expect(await pictures({ log: (m) => said.push(m) }).fetch(['https://site.example/big.jpg'])).toBeNull();
    expect(said).toEqual(['[picture] refused: too big']);
    const t = Date.now();
    expect(await pictures({ timeoutMs: 150 }).fetch(['https://site.example/slow.jpg'])).toBeNull();
    expect(Date.now() - t).toBeLessThan(2000);
  });

  it('a small file of far too many points is refused: the window would need gigabytes to draw it', async () => {
    const said: string[] = [];
    expect(await pictures({ log: (m) => said.push(m) }).fetch(['https://site.example/bomb.png'])).toBeNull();
    expect(said).toEqual(['[picture] refused: too many points']);
    const vp8x = webp('VP8X', 24, [0xff, 0x3f, 0, 0xff, 0x1f, 0]);
    const vp8l = webp('VP8L', 20, [0x2f, 0x7f, 0xc2, 0x77, 0]); // 640 - 1 and 480 - 1, 14 bits each
    for (const [b, n] of [[PNG, 640 * 480], [JPEG, 640 * 480], [jpeg(640, 480, 0xc2), 640 * 480], [WEBP, 640 * 480], [vp8l, 640 * 480], [vp8x, 16384 * 8192]] as const) {
      expect(points(b)).toBe(n);
      for (let cut = 0; cut < b.length; cut++) expect([null, n]).toContain(points(b.subarray(0, cut))); // cut short: never an error, never another size
    }
    // no size, or not where it belongs
    for (const b of [png(0, 480), jpeg(640, 0), Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 8, ...frame(8, 8)]), Buffer.from([0xff, 0xd8, 0, ...frame(8, 8)]), webp('ALPH', 23, [0x9d, 1, 0x2a, 1, 0, 1, 0])]) expect(points(b)).toBeNull();
    expect(points(Buffer.concat([PNG.subarray(0, 8), Buffer.from('\0\0\0\x04tEXt', 'latin1'), PNG.subarray(8)]))).toBeNull();
  });

  it('tries two addresses and no more, and never says in the log which', async () => {
    const said: string[] = [];
    const p = pictures({ log: (m) => said.push(m) });
    expect(await p.fetch(['https://site.example/gone.jpg', 'https://site.example/a.jpg'])).not.toBeNull();
    const before = asked.length;
    expect(await p.fetch(['https://site.example/gone.jpg', 'https://nowhere.example/a.jpg', 'https://site.example/a.jpg'])).toBeNull();
    expect(asked.length).toBe(before + 1);
    expect(said).toEqual(['[picture] refused: status 404', '[picture] refused: status 404', '[picture] refused: ENOTFOUND']);
    expect(await p.fetch([])).toBeNull();
  });

  it('holds 12 pictures for 10 minutes', async () => {
    let now = 0;
    const p = pictures({ now: () => now });
    const codes = [];
    for (let i = 0; i < 13; i++) codes.push((await p.fetch(['https://site.example/a.jpg']))!.slice(6));
    expect(codes.map((c) => !!p.read(c))).toEqual([false, ...Array<boolean>(12).fill(true)]);
    now = 10 * 60_000;
    expect(p.read(codes[12]!)).toBeNull();
  });

  it('the Pi serves it at /show/<code> with the type of its bytes and nosniff; anything else is 404', async () => {
    const p = pictures();
    const at = (await p.fetch(['https://site.example/a.png']))!;
    const srv = voiceServer({ config: loadConfig({}), store: new Store(':memory:'), log: () => {}, onSpent: () => {}, pictures: p });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    try {
      const r = await fetch(base + at);
      expect([r.status, r.headers.get('content-type'), r.headers.get('x-content-type-options'), r.headers.get('cache-control')]).toEqual([200, 'image/png', 'nosniff', 'no-store']);
      expect(Buffer.from(await r.arrayBuffer())).toEqual(PNG);
      for (const path of ['/show/', '/show/abc', `/show/${'x'.repeat(22)}`, `${at}/..`, '/show/https://evil.example/a.jpg']) expect((await fetch(base + path)).status, path).toBe(404);
      expect((await fetch(base + at, { method: 'POST' })).status).toBe(404);
    } finally {
      srv.close();
    }
  });

  it('nginx on the Pi and the dev server pass /show/ on to the brain', () => {
    const file = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
    expect(file('dashboard/docker/nginx.conf')).toMatch(/location \/show\/ \{\s*proxy_pass http:\/\/\$brain;/);
    expect(file('brain/src/dev.ts')).toContain("'/show/':");
  });
});
