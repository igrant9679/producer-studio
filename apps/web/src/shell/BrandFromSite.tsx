// Brand kit → "Fill in from your website" (roadmap step 34): the address, a reading of the page, then what was found, each
// with where it came from and a tick. "Fill in the kit" changes only the kit on screen; Save changes stays the person's.
// How the site talks isn't part of a kit: it is offered as a rule for the space's AI.
import { BRAND_COLOUR_ROLE_NAMES, COLOUR_PLACE_NAMES, type BrandKitDoc, type SiteBrand, type SiteFont, fillKit, withMainColour } from '@producer/core'
import { Globe, Wand2 } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, waitForJob } from '../lib/api'
import { brandApi } from '../lib/brandApi'
import { toast, toastError } from '../lib/toast'
import { SaveRuleButton } from './rules/SaveRule'
import { Modal, Spinner } from './ui'

const NAME_FROM: Record<NonNullable<SiteBrand['name']>['from'], string> = {
  site: 'what the site calls itself',
  title: 'the page’s title',
  logo: 'the logo’s description',
  address: 'the address',
}

const fontFrom = (f: SiteFont) =>
  f.same ? `the page uses ${f.site}` : f.site ? `the page uses ${f.site}, which Producer doesn’t have: this is the nearest` : 'the page uses whatever font each device has: this is the nearest'

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

function Row({ id, label, on, onChange, from, children }: { id: string; label: string; on?: boolean; onChange?: (on: boolean) => void; from?: ReactNode; children: ReactNode }) {
  return (
    <div className="ps-bfs-row" role="group" aria-labelledby={id}>
      {onChange ? <input type="checkbox" checked={!!on} onChange={(e) => onChange(e.target.checked)} aria-labelledby={id} /> : <span />}
      <div>
        <strong id={id}>{label}</strong>
        <div className="ps-bfs-value">{children}</div>
        {from && <p className="muted ps-bfs-from">{from}</p>}
      </div>
    </div>
  )
}

export function BrandFromSite({ workspaceId, kit, onFill, onClose }: { workspaceId: string; kit: BrandKitDoc; onFill: (doc: BrandKitDoc) => void; onClose: () => void }) {
  const [url, setUrl] = useState('')
  const [tone, setTone] = useState(true)
  const [reading, setReading] = useState<string>()
  const [error, setError] = useState<string>()
  const [found, setFound] = useState<{ jobId: string; brand: SiteBrand }>()
  const [take, setTake] = useState({ name: true, colours: true, headline: true, body: true, logo: true })
  // the colour the person made the main one (else the reading's own)
  const [main, setMain] = useState<string>()
  const [filling, setFilling] = useState(false)
  // the reading going on: closing the box stops it
  const job = useRef<string | undefined>(undefined)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      if (job.current) void api.cancelJob(job.current).catch(() => undefined)
    }
  }, [])

  async function read() {
    if (!url.trim() || reading) return
    setError(undefined)
    setReading('Opening the page')
    try {
      const j = await brandApi.readSite(workspaceId, url.trim(), tone)
      job.current = j.id
      if (!alive.current) return void api.cancelJob(j.id).catch(() => undefined)
      const done = await waitForJob<SiteBrand>(j.id, (x) => alive.current && x.message && x.status !== 'done' && setReading(x.message), 700, { patienceMs: 60_000 })
      job.current = undefined
      if (alive.current && done.result) {
        setMain(undefined)
        setFound({ jobId: j.id, brand: done.result })
      }
    } catch (e) {
      job.current = undefined
      if (alive.current) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (alive.current) setReading(undefined)
    }
  }

  async function fill() {
    if (!found) return
    const { brand, jobId } = found
    setFilling(true)
    try {
      let logoAssetId: string | undefined
      if (take.logo && brand.logo) {
        // now it is wanted, the logo becomes an image of the space like any uploaded one
        const res = await fetch(brandApi.sitePicture(workspaceId, jobId, 'logo.png'), { credentials: 'include' })
        if (!res.ok) throw new Error('The logo’s picture is gone. Read the website again, or untick the logo.')
        const name = (brand.name?.value ?? 'Website').replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'Website'
        logoAssetId = (await api.upload(workspaceId, new File([await res.blob()], `${name} logo.png`, { type: 'image/png' }))).asset.id
      }
      onFill(fillKit(kit, { ...brand, colours: main ? withMainColour(brand.colours, main) : brand.colours }, { ...take, ...(logoAssetId ? { logoAssetId } : {}) }))
      toast('Filled in from the website. Look it over, then press Save changes.')
      onClose()
    } catch (e) {
      toastError(e)
      if (alive.current) setFilling(false)
    }
  }

  if (!found)
    return (
      <Modal
        title="Fill in from your website"
        subtitle="Producer opens the page and reads its colours, fonts, logo and name. You check what it found; nothing is saved until you press Save changes."
        onClose={onClose}
        width={520}
        initialFocus="#brand-site-url"
        footer={
          <>
            <button className="btn" onClick={onClose}>Cancel</button>
            <button className="btn primary" onClick={() => void read()} disabled={!url.trim() || !!reading}>{reading ? <Spinner size={13} /> : <Globe size={14} />} Read the website</button>
          </>
        }
      >
        <form onSubmit={(e) => { e.preventDefault(); void read() }}>
          <label className="label" htmlFor="brand-site-url">Your website’s address</label>
          <input id="brand-site-url" className="input" inputMode="url" autoComplete="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="yourcompany.com" disabled={!!reading} aria-invalid={!!error} aria-describedby={error ? 'brand-site-err' : undefined} />
        </form>
        <label className="ps-bfs-tick">
          <input type="checkbox" checked={tone} onChange={(e) => setTone(e.target.checked)} disabled={!!reading} />
          <span>
            Also say how it talks
            <span className="muted">Your space’s AI reads the page’s words and writes one rule you can keep (a cent or two). The rest uses no AI.</span>
          </span>
        </label>
        {reading && <p className="ps-bfs-status" role="status"><Spinner size={13} /> {reading}…</p>}
        {error && <p id="brand-site-err" className="ps-field-err" role="alert">{error}</p>}
      </Modal>
    )

  const b = found.brand
  const colours = main ? withMainColour(b.colours, main) : b.colours
  const set = (k: keyof typeof take) => (on: boolean) => setTake((t) => ({ ...t, [k]: on }))
  const { headline, body } = b.fonts
  const any = (take.name && b.name) || (take.colours && b.colours.length) || (take.headline && headline) || (take.body && body) || (take.logo && b.logo)
  return (
    <Modal
      title="What the website shows"
      subtitle="Untick anything that isn’t right. This fills in the kit on your screen; press Save changes there to keep it."
      onClose={onClose}
      width={720}
      footer={
        <>
          <button className="btn ghost" onClick={() => setFound(undefined)} disabled={filling}>Try another address</button>
          <span className="spacer" />
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={() => void fill()} disabled={!any || filling}>{filling ? <Spinner size={13} /> : <Wand2 size={14} />} Fill in the kit</button>
        </>
      }
    >
      <div className="ps-bfs">
        <figure className="ps-bfs-page">
          <img src={brandApi.sitePicture(workspaceId, found.jobId, 'page.jpg')} alt={`The top of ${b.title || b.url}`} />
          <figcaption className="muted">{b.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</figcaption>
        </figure>
        <div className="ps-bfs-rows">
          {b.name && (
            <Row id="bfs-name" label="Brand name" on={take.name} onChange={set('name')} from={`From ${NAME_FROM[b.name.from]}${kit.name && kit.name !== b.name.value ? `. Now: ${kit.name}` : ''}`}>
              {b.name.value}
            </Row>
          )}
          {b.colours.length > 0 && (
            <Row id="bfs-colours" label="Colours" on={take.colours} onChange={set('colours')} from="The main one is the background of scenes: press another to make it the main one. They replace the kit’s colours.">
              <ul className="ps-bfs-colours">
                {colours.map((c) => (
                  <li key={c.hex}>
                    {c.role !== 'main' && c.places.length ? (
                      <button type="button" className="ps-suggest-dot" style={{ background: c.hex }} aria-label={`Make ${c.hex} the main colour`} title="Make this the main colour" onClick={() => setMain(c.hex)} />
                    ) : (
                      <span className="ps-suggest-dot" style={{ background: c.hex }} aria-hidden />
                    )}
                    <span>
                      {BRAND_COLOUR_ROLE_NAMES[c.role]} <code>{c.hex}</code>
                      <span className="muted">{c.places.length ? `from ${list(c.places.slice(0, 3).map((p) => COLOUR_PLACE_NAMES[p]))}` : 'not on the page: chosen to be readable on the main colour'}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Row>
          )}
          {headline && (
            <Row id="bfs-headline" label="Headline font" on={take.headline} onChange={set('headline')} from={`${fontFrom(headline)[0].toUpperCase()}${fontFrom(headline).slice(1)}.`}>
              <span style={{ fontFamily: `'${headline.use}', sans-serif`, fontWeight: 700 }}>{headline.use}</span>
            </Row>
          )}
          {body && (
            <Row id="bfs-body" label="Body font" on={take.body} onChange={set('body')} from={`${fontFrom(body)[0].toUpperCase()}${fontFrom(body).slice(1)}.`}>
              <span style={{ fontFamily: `'${body.use}', sans-serif` }}>{body.use}</span>
            </Row>
          )}
          {((headline?.site && !headline.same) || (body?.site && !body.same)) && <p className="muted ps-bfs-note">A website’s font files are licensed to that website, so they aren’t copied. If you have a licence, use Upload a font on this page.</p>}
          {b.logo ? (
            <Row id="bfs-logo" label="Logo" on={take.logo} onChange={set('logo')} from={b.logo.from === 'logo' ? 'The logo at the top of the page.' : 'The site’s icon: no logo was found at the top of the page.'}>
              <span className="ps-bfs-logo" style={{ background: b.logo.on }}><img src={brandApi.sitePicture(workspaceId, found.jobId, 'logo.png')} alt="The logo found" /></span>
            </Row>
          ) : (
            <Row id="bfs-logo" label="Logo">No logo was found. You can upload one on this page.</Row>
          )}
          {b.tone && (
            <Row id="bfs-tone" label="How it talks" from={b.tone.example ? `For example, on the page: “${b.tone.example}”` : undefined}>
              <p>{b.tone.rule}</p>
              <SaveRuleButton text={b.tone.rule} where="writing" from={{ source: 'website' }} workspaceId={workspaceId} className="btn sm" />
              <p className="muted ps-bfs-from">This isn’t part of the kit: as a rule, every AI that writes in this space follows it.</p>
            </Row>
          )}
          {b.toneNote && <Row id="bfs-tone" label="How it talks">{b.toneNote}</Row>}
        </div>
      </div>
    </Modal>
  )
}
