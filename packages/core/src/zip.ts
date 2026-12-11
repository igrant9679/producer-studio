// A zip written as it streams (Ready to post, part 8c: the post kit). Videos and JPGs are already compressed, so each
// file is stored as it is; its CRC and size go in a data descriptor after its bytes, so nothing has to be read twice
// or held in memory. Plain zip (not zip64): the whole kit must stay under 4 GB, which `ZIP_MAX_BYTES` says.

const TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

/** The CRC-32 zip uses, carried on from `crc` (0 to start). */
export function crc32(bytes: Uint8Array, crc = 0): number {
  let c = (crc ^ 0xffffffff) >>> 0
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** The most a plain zip can hold: every size and offset in it is 32 bits. */
export const ZIP_MAX_BYTES = 0xffffffff

/** A file's time as zip keeps it (MS-DOS: two-second steps, local time, 1980 at the earliest). */
export function dosTime(d: Date): { time: number; date: number } {
  const y = Math.max(1980, d.getFullYear())
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

/** A name that unpacks the same everywhere: no folders, none of the characters Windows refuses. */
export function zipName(name: string): string {
  const clean = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
  return clean.slice(0, 180) || 'file'
}

interface Entry {
  name: Uint8Array
  time: number
  date: number
  crc: number
  size: number
  offset: number
}

const STORED_FLAGS = 0x0808 // a data descriptor follows each file; names are UTF-8

/**
 * Writes a zip in order: `start(name)` gives the bytes before a file, `end(crc, size)` the bytes after it, `finish()`
 * the directory at the end. The caller sends the file's own bytes between, working out its CRC with `crc32`.
 */
export class ZipWriter {
  private entries: Entry[] = []
  private offset = 0
  private open: Omit<Entry, 'crc' | 'size'> | null = null
  private used = new Set<string>()

  /** How many bytes have been given out so far. */
  get length(): number {
    return this.offset
  }

  /** The bytes before a file's own. Two files can't share a name: the second becomes "name (2).ext". */
  start(name: string, when: Date = new Date()): Uint8Array {
    if (this.open) throw new Error('The last file in the zip isn’t finished')
    let n = zipName(name)
    for (let k = 2; this.used.has(n.toLowerCase()); k++) n = zipName(name).replace(/(\.[^.]*)?$/, (ext) => ` (${k})${ext}`)
    this.used.add(n.toLowerCase())
    const bytes = new TextEncoder().encode(n)
    const { time, date } = dosTime(when)
    const h = new Uint8Array(30 + bytes.length)
    const v = new DataView(h.buffer)
    v.setUint32(0, 0x04034b50, true)
    v.setUint16(4, 20, true)
    v.setUint16(6, STORED_FLAGS, true)
    v.setUint16(8, 0, true)
    v.setUint16(10, time, true)
    v.setUint16(12, date, true)
    // CRC and sizes: in the descriptor after the file
    v.setUint16(26, bytes.length, true)
    v.setUint16(28, 0, true)
    h.set(bytes, 30)
    this.open = { name: bytes, time, date, offset: this.offset }
    this.offset += h.length
    return h
  }

  /** The bytes after a file's own: its CRC and size. */
  end(crc: number, size: number): Uint8Array {
    if (!this.open) throw new Error('No file in the zip was started')
    this.offset += size
    const d = new Uint8Array(16)
    const v = new DataView(d.buffer)
    v.setUint32(0, 0x08074b50, true)
    v.setUint32(4, crc >>> 0, true)
    v.setUint32(8, size, true)
    v.setUint32(12, size, true)
    this.entries.push({ ...this.open, crc: crc >>> 0, size })
    this.open = null
    this.offset += d.length
    if (this.offset > ZIP_MAX_BYTES) throw new Error('The zip is past 4 GB')
    return d
  }

  /** A whole small file (a text file, a picture) at once. */
  file(name: string, data: Uint8Array, when?: Date): Uint8Array[] {
    return [this.start(name, when), data, this.end(crc32(data), data.length)]
  }

  /** The directory at the end. */
  finish(): Uint8Array {
    if (this.open) throw new Error('The last file in the zip isn’t finished')
    const size = this.entries.reduce((s, e) => s + 46 + e.name.length, 0)
    const out = new Uint8Array(size + 22)
    const v = new DataView(out.buffer)
    let p = 0
    for (const e of this.entries) {
      v.setUint32(p, 0x02014b50, true)
      v.setUint16(p + 4, 20, true)
      v.setUint16(p + 6, 20, true)
      v.setUint16(p + 8, STORED_FLAGS, true)
      v.setUint16(p + 10, 0, true)
      v.setUint16(p + 12, e.time, true)
      v.setUint16(p + 14, e.date, true)
      v.setUint32(p + 16, e.crc, true)
      v.setUint32(p + 20, e.size, true)
      v.setUint32(p + 24, e.size, true)
      v.setUint16(p + 28, e.name.length, true)
      // no extra field, comment, disk number or attributes
      v.setUint32(p + 42, e.offset, true)
      out.set(e.name, p + 46)
      p += 46 + e.name.length
    }
    v.setUint32(p, 0x06054b50, true)
    v.setUint16(p + 8, this.entries.length, true)
    v.setUint16(p + 10, this.entries.length, true)
    v.setUint32(p + 12, size, true)
    v.setUint32(p + 16, this.offset, true)
    this.offset += out.length
    return out
  }
}
