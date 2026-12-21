import { describe, expect, it } from 'vitest'
import type { BrandKitDoc } from './api'
import { contrastRatio } from './brand'
import { type ColourPlace, type SiteReading, chroma, fillKit, nearestFont, plainFamily, siteBrand, siteColours, siteFont, siteName, withMainColour } from './brandSite'

const c = (hex: string, place: ColourPlace, n = 1) => ({ hex, place, n })
const reading = (r: Partial<SiteReading> = {}): SiteReading => ({ title: 'Acme', colours: [], loadedFonts: [], words: [], ...r })

describe('colours from a website, in the order a kit uses them', () => {
  it('the button’s colour is the main one, with an accent that stands out on it and words that can be read on it', () => {
    const out = siteColours([c('#ffffff', 'page', 3), c('#1a1a1a', 'text', 9), c('#0b3d91', 'buttons', 4), c('#ffb400', 'logo', 2), c('#0b3d91', 'links', 10)])
    expect(out.map((x) => x.role)).toEqual(['main', 'accent', 'words', 'more'])
    expect(out[0]).toMatchObject({ hex: '#0b3d91', places: ['buttons', 'links'] })
    expect(out[1]).toMatchObject({ hex: '#ffb400', places: ['logo'] })
    expect(out[2]).toMatchObject({ hex: '#ffffff', places: ['page'] })
    expect(contrastRatio(out[2].hex, out[0].hex)).toBeGreaterThan(4.5)
  })
  it('many links are not many times the evidence of one button', () => {
    expect(siteColours([c('#cc0000', 'links', 400), c('#006644', 'buttons', 3)])[0].hex).toBe('#006644')
  })
  it('shades of one colour are one', () => {
    const out = siteColours([c('#0b3d91', 'buttons', 3), c('#0d4099', 'links', 1), c('#093a8c', 'headings', 1)])
    expect(out.filter((x) => chroma(x.hex) > 0.18 && x.places.length)).toHaveLength(1)
    expect(out[0].places).toEqual(['buttons', 'links', 'headings'])
  })
  it('a page in black and white: its darkest is the main one', () => {
    const out = siteColours([c('#ffffff', 'page', 3), c('#111111', 'text', 5), c('#777777', 'links', 2)])
    expect(out[0].hex).toBe('#111111')
    expect(out[2].hex).toBe('#ffffff')
  })
  it('always gives words that can be read on the main colour, made up (with no places) when the page has none', () => {
    for (const hex of ['#ffe600', '#0b3d91', '#808080', '#ff5a5f', '#00c2a8']) {
      const out = siteColours([c(hex, 'buttons', 3)])
      expect(out).toHaveLength(3)
      expect(contrastRatio(out[2].hex, out[0].hex), hex).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(out[1].hex, out[0].hex), hex).toBeGreaterThanOrEqual(3)
      expect(out[2].places).toEqual([])
    }
  })
  it('another can be made the main one: the words and accent are chosen again for it, and none is lost', () => {
    const out = siteColours([c('#b45309', 'logo', 3), c('#1d4ed8', 'logo', 2), c('#0f766e', 'logo', 1), c('#111827', 'buttons', 1), c('#ffffff', 'page', 3)])
    const blue = withMainColour(out, '#1d4ed8')
    expect(blue[0]).toMatchObject({ hex: '#1d4ed8', role: 'main', places: ['logo'] })
    expect(contrastRatio(blue[2].hex, '#1d4ed8')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(blue[1].hex, '#1d4ed8')).toBeGreaterThanOrEqual(3)
    expect(blue.map((x) => x.hex)).toEqual(expect.arrayContaining(['#b45309', '#0f766e', '#111827']))
    expect(new Set(blue.map((x) => x.hex)).size).toBe(blue.length)
    const back = withMainColour(blue, '#b45309')
    expect(back[0].hex).toBe('#b45309')
    expect(withMainColour(out, '#123123')).toBe(out)
  })
  it('never more than six, none twice, and nothing from nothing', () => {
    const many = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c'].map((h) => c(h, 'links'))
    const out = siteColours(many)
    expect(out.length).toBeLessThanOrEqual(6)
    expect(new Set(out.map((x) => x.hex)).size).toBe(out.length)
    expect(siteColours([])).toEqual([])
    expect(siteColours([c('tomato', 'buttons')])).toEqual([])
  })
})

describe('fonts from a website', () => {
  it('the same font when Producer has it, however the site names the file', () => {
    for (const stack of ['Inter, sans-serif', '"Inter Variable", sans-serif', '__Inter_a1b2c3, __Inter_Fallback_a1b2c3', "'inter'"]) expect(siteFont(stack), stack).toEqual({ site: expect.stringMatching(/^inter$/i), use: 'Inter', same: true })
    expect(siteFont('"Playfair Display", serif')).toMatchObject({ use: 'Playfair Display', same: true })
  })
  it('else the nearest it has, saying what the page uses', () => {
    expect(siteFont('"Proxima Nova", sans-serif')).toEqual({ site: 'Proxima Nova', use: 'Montserrat', same: false })
    expect(siteFont('Tiempos Text, serif')?.use).toBe('Playfair Display')
    expect(siteFont('"Acme Unheard Of", serif')?.use).toBe('Playfair Display')
    expect(siteFont('"Acme Unheard Of", sans-serif')?.use).toBe('Inter')
    expect(nearestFont('PT Sans Serif Pro')).toBe('Inter')
    expect(nearestFont('Fira Code')).toBe('JetBrains Mono')
  })
  it('a page that uses the device’s own font has chosen none', () => {
    for (const s of ['system-ui, -apple-system, "Segoe UI", Roboto', '-apple-system, sans-serif', 'Arial, Helvetica, sans-serif']) {
      expect(siteFont(s)?.site, s).toBeUndefined()
      expect(siteFont(s)?.same).toBe(false)
    }
    // Roboto as a web font is a choice
    expect(siteFont('Roboto, sans-serif', ['Roboto'])).toMatchObject({ site: 'Roboto' })
    expect(siteFont('')).toBeUndefined()
  })
  it('the first font with a file wins over one the page only asks for', () => {
    expect(siteFont('"Missing One", Poppins, sans-serif', ['Poppins'])).toMatchObject({ use: 'Poppins', same: true })
  })
  it('drops a weight from a name', () => {
    expect(plainFamily('Graphik-Semibold')).toBe('Graphik')
    expect(plainFamily('Space Grotesk')).toBe('Space Grotesk')
  })
})

describe('its name', () => {
  it('what it calls itself, else its title’s part that is the address, else the logo’s words, else the address', () => {
    expect(siteName({ title: 'x', siteName: ' Acme  Tools ' }, 'acme.com')).toEqual({ value: 'Acme Tools', from: 'site' })
    expect(siteName({ title: 'x', orgName: 'Acme Inc' }, 'acme.com')?.value).toBe('Acme Inc')
    expect(siteName({ title: 'Invoices made simple | Acme Tools' }, 'www.acmetools.com')).toEqual({ value: 'Acme Tools', from: 'title' })
    expect(siteName({ title: 'Home', logoAlt: 'Acme logo' }, 'zz.com')).toEqual({ value: 'Acme', from: 'logo' })
    expect(siteName({ title: 'Home' }, 'www.acme.co.uk')).toEqual({ value: 'Acme', from: 'address' })
  })
})

describe('filling in a kit', () => {
  const kit: BrandKitDoc = { name: 'Old', colors: ['#111111', '#222222'], fonts: { headline: 'Oswald', body: 'Inter' }, logoAssetId: 'as_old', captionPreset: 'clean', voice: 'am_eric' }
  const b = siteBrand(reading({ siteName: 'Acme', colours: [c('#0b3d91', 'buttons')], headlineFont: 'Poppins', bodyFont: 'Montserrat' }), 'https://acme.com/')
  it('takes only what is ticked, and leaves captions and voice alone', () => {
    expect(fillKit(kit, b, {})).toEqual(kit)
    const all = fillKit(kit, b, { name: true, colours: true, headline: true, body: true, logoAssetId: 'as_new' })
    expect(all).toMatchObject({ name: 'Acme', fonts: { headline: 'Poppins', body: 'Montserrat' }, logoAssetId: 'as_new', captionPreset: 'clean', voice: 'am_eric' })
    expect(all.colors[0]).toBe('#0b3d91')
    expect(fillKit(kit, b, { body: true }).fonts).toEqual({ headline: 'Oswald', body: 'Montserrat' })
    expect(kit.name).toBe('Old')
  })
})
