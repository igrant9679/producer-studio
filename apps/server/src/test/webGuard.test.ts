// The guard for "a website as B-roll" (part 6c): which addresses the server may fetch a page from, and the proxy every
// request of the capture's browser goes through. Written before the capture itself.
import http from 'node:http'
import net from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AddressRefused, checkAddress, checkHost, isPublicIp, startGuardProxy, WEB_PORTS } from '../media/webGuard'

describe('which addresses are public (a website as B-roll, part 6c)', () => {
  it('lets public IPv4 and IPv6 through', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.32.0.1', '100.128.0.1', '11.0.0.1', '2606:4700:4700::1111', '2a00:1450:4001:82a::200e', '::ffff:8.8.8.8']) expect(isPublicIp(ip), ip).toBe(true)
  })
  it('refuses the server itself, private networks, the cloud metadata address and every special range', () => {
    for (const ip of [
      '127.0.0.1', '127.255.255.254', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '169.254.0.1', '100.64.0.1', '100.127.255.255',
      '192.0.2.1', '198.18.0.1', '198.51.100.7', '203.0.113.9', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255',
      '::', '::1', 'fe80::1', 'fc00::1', 'fd00:ec2::254', 'ff02::1', '2001:db8::1', '100::1', 'fec0::1',
      // an IPv4 inside an IPv6: mapped, compatible, NAT64, 6to4, Teredo
      '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:169.254.169.254', '::ffff:10.0.0.1', '::127.0.0.1', '64:ff9b::a9fe:a9fe', '2002:7f00:1::1', '2002:a00:1::', '2001:0:4136:e378:8000:63bf:3fff:fdd2',
      '[::1]', 'fe80::1%eth0',
    ]) expect(isPublicIp(ip), ip).toBe(false)
  })
  it('is false for anything that is not an IP', () => {
    for (const s of ['', 'example.com', '127.0.0.1.nip.io', '1.2.3', '::g', '1.2.3.4.5']) expect(isPublicIp(s), s).toBe(false)
  })
})

describe('checking an address someone typed (part 6c)', () => {
  const table: Record<string, string[]> = {
    'example.com': ['93.184.216.34'],
    'mixed.example': ['93.184.216.34', '10.0.0.7'],
    'v6.example': ['2606:4700::6810:84e5'],
    'rebind.example': ['169.254.169.254'],
    'mapped.example': ['::ffff:127.0.0.1'],
  }
  const resolve = async (h: string) => {
    if (!(h in table)) throw new Error('ENOTFOUND')
    return table[h]
  }
  const refused = async (url: string, why: RegExp) => {
    await expect(checkAddress(url, { resolve })).rejects.toThrow(AddressRefused)
    await expect(checkAddress(url, { resolve })).rejects.toThrow(why)
  }

  it('takes a public website, with or without https://, and says where it will connect', async () => {
    const a = await checkAddress('example.com/pricing', { resolve })
    expect([a.url.href, a.port, a.ip, a.host]).toEqual(['https://example.com/pricing', 443, '93.184.216.34', 'example.com'])
    const b = await checkAddress('  http://EXAMPLE.com.:8080/x?y=1 ', { resolve })
    expect([b.url.protocol, b.port, b.host]).toEqual(['http:', 8080, 'example.com'])
    expect((await checkAddress('https://v6.example', { resolve })).ip).toBe('2606:4700::6810:84e5')
    expect((await checkAddress('http://93.184.216.34/', { resolve })).ip).toBe('93.184.216.34')
    expect([...WEB_PORTS].sort((x, y) => x - y)).toEqual([80, 443, 8080, 8443])
  })

  it('refuses other schemes, sign-in details in the address and ports that are not for websites', async () => {
    await refused('ftp://example.com/', /Only web addresses/)
    await refused('file:///etc/passwd', /Only web addresses/)
    await refused('javascript:alert(1)', /Only web addresses/)
    await refused('data:text/html,hi', /Only web addresses/)
    await refused('gopher://example.com/', /Only web addresses/)
    await refused('http://user:secret@example.com/', /user name or password/)
    await refused('http://example.com:22/', /Port 22 isn’t one websites are served on/)
    await refused('http://example.com:6379/', /Port 6379/)
    await refused('https://' + 'a'.repeat(2050) + '.com', /too long/)
    await refused('http://exa mple.com', /isn’t a web address|couldn’t be found/)
  })

  it('refuses the server itself and private names in every spelling', async () => {
    for (const u of ['http://localhost/', 'http://localhost.:80/', 'http://LOCALHOST/', 'http://app.localhost/', 'http://db.internal/', 'http://printer.local/', 'http://nas.lan/', 'http://intranet/', 'http://router.home.arpa/']) await refused(u, /private network/)
    for (const u of ['http://127.0.0.1/', 'http://127.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://0177.0.0.1/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://0.0.0.0/', 'http://169.254.169.254/latest/meta-data/', 'http://[fd00:ec2::254]/', 'http://10.0.0.1:8080/', 'http://192.168.0.1/']) await refused(u, /private or internal address/)
  })

  it('refuses a name when any of its addresses is private (or it resolves to the metadata address), and says when it can’t be found', async () => {
    await refused('https://mixed.example/', /mixed\.example points at a private or internal address \(10\.0\.0\.7\)/)
    await refused('https://rebind.example/', /169\.254\.169\.254/)
    await refused('https://mapped.example/', /::ffff:127\.0\.0\.1/)
    await refused('https://nowhere.example/', /couldn’t be found/)
    await expect(checkHost('example.com', 443, { resolve: async () => [] })).rejects.toThrow(/couldn’t be found/)
  })
})

describe('the guard proxy every request of the capture goes through (part 6c)', () => {
  let target: http.Server
  let port = 0
  const seen: string[] = []
  beforeAll(async () => {
    target = http.createServer((req, res) => {
      seen.push(`${req.headers.host} ${req.url}`)
      if (req.url === '/big') res.end(Buffer.alloc(400_000, 97))
      else res.end('hello from ' + req.headers.host)
    })
    await new Promise<void>((r) => target.listen(0, '127.0.0.1', r))
    port = (target.address() as AddressInfo).port
  })
  afterAll(() => new Promise<void>((r) => target.close(() => r())))

  // the test's own server is the only "public" address; names come from a table
  let calls = 0
  const opts = () => ({
    allowIp: (ip: string) => ip === '127.0.0.1',
    ports: new Set([port, 443]),
    resolve: async (h: string) => {
      calls++
      const t: Record<string, string[]> = { 'site.test': ['127.0.0.1'], 'evil.test': ['10.0.0.5'], 'meta.test': ['169.254.169.254'] }
      if (!t[h]) throw new Error('ENOTFOUND')
      return t[h]
    },
  })
  // a plain http request through the proxy
  const viaProxy = (proxy: string, url: string) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const p = new URL(proxy)
      const r = http.request({ host: p.hostname, port: Number(p.port), path: url, headers: { host: new URL(url).host } }, (res) => {
        let body = ''
        res.on('data', (d) => (body += d))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
        res.on('error', reject)
      })
      r.on('error', reject)
      r.end()
    })
  // a CONNECT tunnel through the proxy, then a plain request inside it
  const tunnel = (proxy: string, hostPort: string, inner?: string) =>
    new Promise<string>((resolve) => {
      const p = new URL(proxy)
      const s = net.connect(Number(p.port), p.hostname, () => s.write(`CONNECT ${hostPort} HTTP/1.1\r\nHost: ${hostPort}\r\n\r\n`))
      let got = ''
      let sent = false
      s.on('data', (d) => {
        got += d
        if (!sent && inner && got.startsWith('HTTP/1.1 200')) { sent = true; s.write(inner) }
      })
      s.on('close', () => resolve(got))
      s.on('error', () => resolve(got))
      setTimeout(() => s.destroy(), 1500)
    })

  it('passes a request to an allowed site, connecting to the address it checked, and counts the bytes', async () => {
    const g = await startGuardProxy(opts())
    try {
      calls = 0
      const r = await viaProxy(g.url, `http://site.test:${port}/page`)
      expect(r).toEqual({ status: 200, body: `hello from site.test:${port}` })
      expect(seen.at(-1)).toBe(`site.test:${port} /page`)
      expect(calls).toBe(1)
      expect(g.bytes()).toBeGreaterThan(10)
      expect(g.refused).toEqual([])
    } finally {
      await g.close()
    }
  })

  it('refuses requests to private names, private addresses and other ports, plain or tunnelled, and lists them', async () => {
    const g = await startGuardProxy(opts())
    try {
      const before = seen.length
      expect((await viaProxy(g.url, `http://evil.test:${port}/`)).status).toBe(403)
      expect((await viaProxy(g.url, `http://meta.test:${port}/latest/meta-data/`)).status).toBe(403)
      expect((await viaProxy(g.url, `http://10.0.0.5:${port}/`)).status).toBe(403)
      expect((await viaProxy(g.url, `http://site.test:22/`)).status).toBe(403)
      expect(await tunnel(g.url, 'evil.test:443')).toMatch(/^HTTP\/1\.1 403/)
      expect(await tunnel(g.url, '169.254.169.254:443')).toMatch(/^HTTP\/1\.1 403/)
      expect(await tunnel(g.url, `site.test:${port + 1 === 443 ? port + 2 : port + 1}`)).toMatch(/^HTTP\/1\.1 403/)
      expect(seen.length).toBe(before)
      expect(g.refused.join('\n')).toMatch(/evil\.test.*10\.0\.0\.5/)
      expect(g.refused.join('\n')).toMatch(/169\.254\.169\.254/)
      expect(g.refused).toHaveLength(7)
    } finally {
      await g.close()
    }
  })

  it('tunnels to an allowed site (https and WebSockets over TLS go this way)', async () => {
    const g = await startGuardProxy(opts())
    try {
      const got = await tunnel(g.url, `site.test:${port}`, `GET /in-tunnel HTTP/1.1\r\nHost: site.test\r\nConnection: close\r\n\r\n`)
      expect(got).toMatch(/^HTTP\/1\.1 200 Connection Established/)
      expect(got).toContain('hello from site.test')
      expect(seen.at(-1)).toBe('site.test /in-tunnel')
    } finally {
      await g.close()
    }
  })

  it('cuts the connection once a capture has fetched more than its limit', async () => {
    const g = await startGuardProxy({ ...opts(), maxBytes: 100_000 })
    try {
      const r = await viaProxy(g.url, `http://site.test:${port}/big`).catch(() => ({ status: -1, body: '' }))
      expect(r.body.length).toBeLessThan(400_000)
      expect(g.bytes()).toBeGreaterThan(100_000)
    } finally {
      await g.close()
    }
  })
})
