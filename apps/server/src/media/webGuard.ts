// The guard for "a website as B-roll" ("Cut-outs, websites, physics and maths", part 6c): the one place that decides
// which addresses the server may fetch a web page from. The server fetching a page someone typed is the main security
// risk of that part, so this was written and tested before anything else in it.
//
//   - checkAddress(url): only http and https, no user name or password in it, the usual ports, a host that is a name or
//     a public address; the name is resolved and refused if ANY of its addresses is not public (the server itself,
//     loopback, a private network, link-local and the cloud metadata address 169.254.169.254, carrier-grade NAT,
//     multicast, documentation and reserved ranges; IPv6 the same, with IPv4 inside IPv6 unwrapped and checked).
//   - startGuardProxy(): a forward proxy on loopback that the capture's Chrome sends EVERY request through (pages,
//     pictures, scripts, redirects, WebSockets). Each request's host is resolved and checked the same way, and the proxy
//     connects to the very address it checked, so a name that resolves to a public address for the check and a private
//     one a moment later (DNS rebinding) gets nowhere. It also counts the bytes, so a page cannot fill the disk.
import dns from 'node:dns/promises'
import http from 'node:http'
import net from 'node:net'
import type { AddressInfo } from 'node:net'

/** Why an address was refused, in words for the person who typed it. */
export class AddressRefused extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AddressRefused'
  }
}

/** Ports a public website is served on. Anything else (a database, SSH, an admin port) is refused. */
export const WEB_PORTS: ReadonlySet<number> = new Set([80, 443, 8080, 8443])

const blocked = new net.BlockList()
for (const [a, bits] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, the cloud metadata address
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, and the broadcast address
] as const) blocked.addSubnet(a, bits, 'ipv4')
for (const [a, bits] of [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['100::', 64], // discard
  ['2001:db8::', 32], // documentation
  ['2001::', 32], // Teredo (an IPv4 inside)
  ['fc00::', 7], // unique local (private), AWS's IPv6 metadata address included
  ['fe80::', 10], // link-local
  ['fec0::', 10], // old site-local
  ['ff00::', 8], // multicast
] as const) blocked.addSubnet(a, bits, 'ipv6')

/** The IPv4 address carried inside an IPv6 one, for the forms that carry one (mapped, compatible, NAT64, 6to4). */
function embeddedV4(ip: string): string | undefined {
  const groups = expandV6(ip)
  if (!groups) return undefined
  const v4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`
  const zero = (from: number, to: number) => groups.slice(from, to).every((g) => g === 0)
  if (zero(0, 5) && groups[5] === 0xffff) return v4(groups[6], groups[7]) // ::ffff:a.b.c.d
  if (zero(0, 6) && (groups[6] !== 0 || groups[7] > 1)) return v4(groups[6], groups[7]) // ::a.b.c.d (deprecated)
  if (groups[0] === 0x64 && groups[1] === 0xff9b && zero(2, 6)) return v4(groups[6], groups[7]) // NAT64 64:ff9b::/96
  if (groups[0] === 0x2002) return v4(groups[1], groups[2]) // 6to4
  return undefined
}

/** An IPv6 address as its eight 16-bit groups (an IPv4 tail allowed), or undefined if it is not one. */
function expandV6(ip: string): number[] | undefined {
  let s = ip.replace(/^\[|\]$/g, '').split('%')[0]
  if (net.isIPv6(s) === false) return undefined
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s)
  if (tail) {
    const p = tail[1].split('.').map(Number)
    s = s.slice(0, -tail[1].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16)
  }
  const [head, rest] = s.includes('::') ? s.split('::') : [s, undefined]
  const h = head ? head.split(':') : []
  const r = rest !== undefined ? (rest ? rest.split(':') : []) : []
  const fill = rest !== undefined ? 8 - h.length - r.length : 0
  const all = [...h, ...Array(Math.max(0, fill)).fill('0'), ...r]
  if (all.length !== 8) return undefined
  return all.map((g) => parseInt(g, 16))
}

/** Whether an IP address is on the public internet (anything else is refused). Not an IP at all: false. */
export function isPublicIp(ip: string): boolean {
  const addr = ip.replace(/^\[|\]$/g, '').split('%')[0]
  const kind = net.isIP(addr)
  if (kind === 4) return !blocked.check(addr, 'ipv4')
  if (kind === 6) {
    const inner = embeddedV4(addr)
    if (inner !== undefined && !isPublicIp(inner)) return false
    return !blocked.check(addr, 'ipv6')
  }
  return false
}

/** Names that are never on the public internet, whatever they resolve to. */
const LOCAL_NAME = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|home\.arpa|in-addr\.arpa|ip6\.arpa)$/i

export type Resolver = (host: string) => Promise<string[]>
/** The system's resolver: every address the name has (IPv4 and IPv6). */
export const systemResolver: Resolver = async (host) => (await dns.lookup(host, { all: true, verbatim: true })).map((a) => a.address)

export interface GuardOptions {
  /** Resolves a name to its addresses (tests give a fixed table). */
  resolve?: Resolver
  /** Whether an address may be fetched (isPublicIp; tests allow their own loopback server). */
  allowIp?: (ip: string) => boolean
  /** The ports allowed (WEB_PORTS; tests add their server's). */
  ports?: ReadonlySet<number>
}

/** A host and port checked: where to connect (the first allowed address) and the name it was asked for. */
export interface Checked {
  host: string
  port: number
  ip: string
}

/** Checks a host and port the way every request is checked: the usual ports, a public name, every address public. */
export async function checkHost(hostIn: string, port: number, opts: GuardOptions = {}): Promise<Checked> {
  const allow = opts.allowIp ?? isPublicIp
  const host = hostIn.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (!(opts.ports ?? WEB_PORTS).has(port)) throw new AddressRefused(`Port ${port} isn’t one websites are served on.`)
  if (!host) throw new AddressRefused('That address has no website name in it.')
  let ips: string[]
  if (net.isIP(host)) ips = [host]
  else {
    if (LOCAL_NAME.test(host) || !host.includes('.')) throw new AddressRefused(`${host} is a name on a private network, not a public website.`)
    try {
      ips = await (opts.resolve ?? systemResolver)(host)
    } catch {
      throw new AddressRefused(`${host} couldn’t be found. Check the address.`)
    }
    if (!ips.length) throw new AddressRefused(`${host} couldn’t be found. Check the address.`)
  }
  const bad = ips.find((ip) => !allow(ip))
  if (bad !== undefined) throw new AddressRefused(`${hostIn} points at a private or internal address (${bad}), not a public website.`)
  return { host, port, ip: ips[0] }
}

/** Checks an address a person typed: http or https, no sign-in details in it, then its host (above). */
export async function checkAddress(raw: string, opts: GuardOptions = {}): Promise<{ url: URL } & Checked> {
  const text = String(raw ?? '').trim()
  if (text.length > 2048) throw new AddressRefused('That address is too long.')
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`)
  } catch {
    throw new AddressRefused('That isn’t a web address.')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new AddressRefused('Only web addresses (http or https) can be shown.')
  if (url.username || url.password) throw new AddressRefused('An address with a user name or password in it can’t be shown.')
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80
  const c = await checkHost(url.hostname, port, opts)
  return { url, ...c }
}

export interface GuardProxy {
  /** Where Chrome sends its requests: http://127.0.0.1:port */
  url: string
  /** Bytes fetched so far (requests and answers). */
  bytes(): number
  /** What was refused, newest last (host:port and why). */
  refused: string[]
  close(): Promise<void>
}

/**
 * A forward proxy on loopback for one capture. Plain http requests are re-sent by it to the checked address; https
 * (CONNECT) is tunnelled to the checked address. Anything refused gets a 403 and is listed in `refused`. Past maxBytes
 * every connection is cut.
 */
export async function startGuardProxy(opts: GuardOptions & { maxBytes?: number } = {}): Promise<GuardProxy> {
  const maxBytes = opts.maxBytes ?? 150 * 1024 * 1024
  let bytes = 0
  const refused: string[] = []
  const sockets = new Set<net.Socket>()
  const count = (n: number, ...ends: Array<net.Socket | http.IncomingMessage | http.ServerResponse>) => {
    bytes += n
    if (bytes > maxBytes) for (const e of ends) e.destroy()
  }
  const refuse = (where: string, err: unknown) => {
    refused.push(`${where}: ${err instanceof Error ? err.message : String(err)}`)
  }

  const server = http.createServer(async (req, res) => {
    // a plain http request: its absolute address is in the request line
    let target: URL
    try {
      target = new URL(req.url ?? '')
      if (target.protocol !== 'http:') throw new AddressRefused('Only http goes through as a plain request.')
    } catch (err) {
      refuse(String(req.url), err)
      res.writeHead(400).end()
      return
    }
    let c: Checked
    try {
      c = await checkHost(target.hostname, target.port ? Number(target.port) : 80, opts)
    } catch (err) {
      refuse(target.host, err)
      res.writeHead(403, { 'content-type': 'text/plain' }).end('refused')
      return
    }
    const headers = { ...req.headers }
    delete headers['proxy-connection']
    delete headers['proxy-authorization']
    const up = http.request({ host: c.ip, port: c.port, method: req.method, path: target.pathname + target.search, headers, setHost: false, timeout: 20_000 }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers)
      r.on('data', (d: Buffer) => count(d.length, r, res))
      r.pipe(res)
    })
    up.on('timeout', () => up.destroy())
    up.on('error', () => { if (!res.headersSent) res.writeHead(502).end(); else res.destroy() })
    req.on('data', (d: Buffer) => count(d.length, req, res))
    req.pipe(up)
  })

  // https and WebSockets over TLS: a tunnel to the checked address
  server.on('connect', async (req: http.IncomingMessage, client: net.Socket, head: Buffer) => {
    sockets.add(client)
    client.on('close', () => sockets.delete(client))
    client.on('error', () => undefined)
    const m = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(req.url ?? '')
    let c: Checked
    try {
      if (!m) throw new AddressRefused('Not a host and port.')
      c = await checkHost(m[1], Number(m[2]), opts)
    } catch (err) {
      refuse(String(req.url), err)
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n')
      return
    }
    const up = net.connect({ host: c.ip, port: c.port, timeout: 20_000 })
    sockets.add(up)
    up.on('close', () => { sockets.delete(up); client.destroy() })
    up.on('timeout', () => up.destroy())
    up.on('error', () => client.destroy())
    client.on('close', () => up.destroy())
    up.on('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) up.write(head)
      up.on('data', (d: Buffer) => count(d.length, up, client))
      client.on('data', (d: Buffer) => count(d.length, up, client))
      up.pipe(client)
      client.pipe(up)
    })
  })
  // a WebSocket over plain http (an upgrade through the proxy): refused, a scroll needs none
  server.on('upgrade', (req: http.IncomingMessage, socket: net.Socket) => {
    refuse(String(req.url), new AddressRefused('Plain WebSockets are not let through.'))
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
  })
  server.on('connection', (s: net.Socket) => { sockets.add(s); s.on('close', () => sockets.delete(s)) })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    bytes: () => bytes,
    refused,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy()
        server.close(() => resolve())
      }),
  }
}
