// Templates → Image (roadmap step 27): the quote card and carousel layouts of Pictures to post (step 24), drawn by the
// server in this space's brand with sample words. Pictures are made from an export's own words, so each layout leads to
// Exports & sharing, where Pictures starts, and to the Brand kit, which sets their colours, fonts and logo.
import { PICTURE_SIZES, PICTURE_SIZE_LIST, type PictureSize } from '@producer/core'
import { Image as ImageIcon, Palette, Share2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type PictureTemplates } from '../../lib/api'
import { EmptyState, Spinner, useAsync } from '../ui'

export function ImageTemplates({ workspaceId, query }: { workspaceId: string; query: string }) {
  const navigate = useNavigate()
  const [size, setSize] = useState<PictureSize>('portrait')
  const { data, error, loading, reload } = useAsync<PictureTemplates>(() => api.pictureTemplates(workspaceId, size), [workspaceId, size])
  const q = query.trim().toLowerCase()
  const shown = (data?.templates ?? []).filter((t) => !q || `${t.name} ${t.about}`.toLowerCase().includes(q))

  return (
    <section className="ps-section ps-itpl" aria-labelledby="itpl-title">
      <div className="ps-section-head">
        <ImageIcon size={17} style={{ color: 'var(--cyan)' }} />
        <h2 className="ps-h2" id="itpl-title">Pictures to post, in your brand</h2>
        <span className="spacer" />
        <div className="ps-seg" role="group" aria-label="Size">
          {PICTURE_SIZE_LIST.map((s) => (
            <button key={s} className={size === s ? 'on' : ''} aria-pressed={size === s} onClick={() => setSize(s)} title={PICTURE_SIZES[s].where}>
              {PICTURE_SIZES[s].name}
            </button>
          ))}
        </div>
      </div>
      <p className="muted ps-itpl-intro">
        Quote cards and carousels are made from what you say in a finished video, so every word is yours. These show how they look with your brand kit{data?.brand.name ? ` (${data.brand.name})` : ''}: its colours, fonts and {data?.brand.logo ? 'logo' : 'name'}.
      </p>
      {error ? (
        <div className="ps-alert">Couldn’t show the image templates{error instanceof Error ? `: ${error.message}` : ''}. <button className="btn sm" onClick={reload}>Try again</button></div>
      ) : loading && !data ? (
        <div className="ps-itpl-wait" aria-busy="true"><Spinner size={16} /> Drawing them in your brand…</div>
      ) : shown.length ? (
        <div className="ps-itpl-grid">
          {shown.map((t) => (
            <article key={t.id} className="ps-itpl-card" aria-label={t.name}>
              <div className="ps-itpl-pics" style={{ ['--ar' as string]: `${t.width} / ${t.height}` }}>
                {t.pictures.map((src, n) => (
                  <img key={src} src={src} alt={t.pictures.length > 1 ? `${t.name}, picture ${n + 1} of ${t.pictures.length}` : t.name} loading="lazy" />
                ))}
              </div>
              <h3>{t.name}</h3>
              <p className="muted">{t.about}</p>
              <p className="muted ps-itpl-sizes">Made in: {t.sizes.map((s) => PICTURE_SIZES[s].name).join(', ')}{t.size !== size ? ` (shown ${PICTURE_SIZES[t.size].name.toLowerCase()}: it isn’t made ${PICTURE_SIZES[size].name.toLowerCase()})` : ''}</p>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button className="btn primary sm" onClick={() => navigate('/exports')}><Share2 size={13} /> Make one from a video</button>
                <button className="btn ghost sm" onClick={() => navigate('/brand')}><Palette size={13} /> Change the look</button>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState icon={<ImageIcon size={24} />} title="No image templates match" body="Try “quote” or “carousel”." />
      )}
      <p className="muted ps-itpl-how">
        To make one: open <b>Exports & sharing</b>, press <b>Pictures</b> on a video, pick a line, and choose the sizes. Each picture is checked at the size it is seen in a phone’s feed before you post it.
      </p>
    </section>
  )
}
