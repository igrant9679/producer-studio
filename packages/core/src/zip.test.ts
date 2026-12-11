// The post kit's zip (part 8c): the CRC zip uses, MS-DOS times, names that unpack anywhere, and the layout a stored zip
// with data descriptors must have (checked byte by byte here; the server's test unpacks a real one with another tool).
import { describe, expect, it } from 'vitest'
import { ZIP_MAX_BYTES, ZipWriter, crc32, dosTime, zipName } from './zip'

const u32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint32(at, true)
const u16 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint16(at, true)
const join = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

describe('the post kit’s zip', () => {
  it('works out the standard CRC-32, in one go or in pieces', () => {
    const b = new TextEncoder().encode('123456789')
    expect(crc32(b)).toBe(0xcbf43926)
    expect(crc32(b.subarray(4), crc32(b.subarray(0, 4)))).toBe(0xcbf43926)
    expect(crc32(new Uint8Array(0))).toBe(0)
  })

  it('keeps times as MS-DOS does, from 1980', () => {
    expect(dosTime(new Date(2026, 11, 11, 3, 18, 5))).toEqual({ time: (3 << 11) | (18 << 5) | 2, date: (46 << 9) | (12 << 5) | 11 })
    expect(dosTime(new Date(1970, 0, 1)).date >> 9).toBe(0)
  })

  it('gives names that unpack anywhere, and never two the same', () => {
    expect(zipName('a/b\\c: "why?" <1>|*')).toBe('a b c why 1')
    expect(zipName('..hidden')).toBe('hidden')
    expect(zipName('   ')).toBe('file')
    const z = new ZipWriter()
    z.file('Launch.txt', new Uint8Array([1]))
    z.file('launch.txt', new Uint8Array([2]))
    z.file('Launch.txt', new Uint8Array([3]))
    const end = z.finish()
    const names: string[] = []
    for (let p = 0; u32(end, p) === 0x02014b50; p += 46 + u16(end, p + 28)) names.push(new TextDecoder().decode(end.subarray(p + 46, p + 46 + u16(end, p + 28))))
    expect(names).toEqual(['Launch.txt', 'launch (2).txt', 'Launch (3).txt'])
  })

  it('lays the files out as a stored zip with a descriptor after each, and a directory that points at them', () => {
    const z = new ZipWriter()
    const a = new TextEncoder().encode('hello, kit')
    const big = new Uint8Array(70_000).map((_, i) => (i * 31) % 251)
    const when = new Date(2026, 11, 11, 9, 30, 0)
    // a small file at once, a big one streamed in pieces
    const parts = [...z.file('words to post.txt', a, when)]
    parts.push(z.start('video.mp4', when))
    let crc = 0
    for (let i = 0; i < big.length; i += 16_384) {
      const piece = big.subarray(i, i + 16_384)
      crc = crc32(piece, crc)
      parts.push(piece)
    }
    parts.push(z.end(crc, big.length))
    parts.push(z.finish())
    const zip = join(parts)
    expect(z.length).toBe(zip.length)
    // the first file: header, bytes, descriptor
    expect(u32(zip, 0)).toBe(0x04034b50)
    expect(u16(zip, 6)).toBe(0x0808)
    expect(u16(zip, 8)).toBe(0)
    const n1 = u16(zip, 26)
    expect(new TextDecoder().decode(zip.subarray(30, 30 + n1))).toBe('words to post.txt')
    expect(new TextDecoder().decode(zip.subarray(30 + n1, 30 + n1 + a.length))).toBe('hello, kit')
    const d1 = 30 + n1 + a.length
    expect([u32(zip, d1), u32(zip, d1 + 4), u32(zip, d1 + 8), u32(zip, d1 + 12)]).toEqual([0x08074b50, crc32(a), a.length, a.length])
    // the end record: two files, and where the directory is
    const eocd = zip.length - 22
    expect(u32(zip, eocd)).toBe(0x06054b50)
    expect(u16(zip, eocd + 10)).toBe(2)
    const cd = u32(zip, eocd + 16)
    expect(u32(zip, eocd + 12)).toBe(eocd - cd)
    // each directory entry points at its file's header, with its CRC and size
    const second = cd + 46 + u16(zip, cd + 28)
    expect(u32(zip, second)).toBe(0x02014b50)
    expect(u32(zip, second + 16)).toBe(crc32(big))
    expect(u32(zip, second + 20)).toBe(big.length)
    // the second file's header starts right after the first file's descriptor
    expect(u32(zip, second + 42)).toBe(d1 + 16)
    expect(u32(zip, d1 + 16)).toBe(0x04034b50)
    expect(u32(zip, cd + 42)).toBe(0)
  })

  it('refuses a file started before the last one ended, or a directory with one open', () => {
    const z = new ZipWriter()
    z.start('a')
    expect(() => z.start('b')).toThrow(/isn’t finished/)
    expect(() => z.finish()).toThrow(/isn’t finished/)
    expect(() => new ZipWriter().end(0, 0)).toThrow(/No file/)
    // past 4 GB a plain zip can't say where things are
    const big = new ZipWriter()
    big.start('video.mp4')
    expect(() => big.end(0, ZIP_MAX_BYTES)).toThrow(/4 GB/)
  })
})
