// Ready to post, part 8b: the Thumbnails window says what it does and what is free before anything is made, prices the
// AI picture behind on the space's own key (or says why there is none), makes the designs through the job, shows each
// design's checks at list size, sends a changed frame, typed moment or words when drawing again, and makes one the
// export's thumbnail.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ExportThumbs, Job, ThumbCheck } from '@producer/core'
import { StrictMode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, type ThumbPicture } from '../../lib/api'
import { Thumbnails, ThumbnailsHost, openThumbnails, useThumbnails } from '../Thumbnails'

const ok: ThumbCheck = { listWidth: 170, lines: [11, 12], contrast: 7.4, face: 0, problems: [] }
const THUMBS: ExportThumbs = {
  shape: 'landscape',
  width: 1280,
  height: 720,
  frames: [
    { at: 1.2, why: 'A number: “forty percent of launches stall”' },
    { at: 30, why: 'Part way through' },
  ],
  frameAt: 1.2,
  words: 'Nobody owns it',
  wordOptions: ['Nobody owns it', 'The real fix'],
  wordsBy: 'ai',
  wordProblems: [],
  person: true,
  designs: [
    { design: 'cutout', check: ok, bytes: 90_000 },
    { design: 'brand', check: { ...ok, problems: [{ kind: 'corner', text: 'Something sits in the bottom-right corner, where YouTube shows the video’s length.' }] }, bytes: 120_000 },
    { design: 'headline', check: ok, bytes: 80_000 },
  ],
  rules: 2,
  madeAt: 1000,
}

function server(o: { thumbs?: ExportThumbs | null; picture?: ThumbPicture; made?: ExportThumbs } = {}) {
  let kept: ExportThumbs | null = o.thumbs === undefined ? null : o.thumbs
  const thumbs = vi.spyOn(api, 'thumbs').mockImplementation(async () => ({ thumbs: kept, picture: o.picture ?? { provider: 'openai', cents: 6 } }))
  const makeThumbs = vi.spyOn(api, 'makeThumbs').mockImplementation(async () => ({ id: 'job_th', status: 'queued', progress: 0 }) as never)
  vi.spyOn(api, 'job').mockImplementation(async () => {
    kept = o.made ?? THUMBS
    return { id: 'job_th', status: 'done', progress: 1, result: { thumbs: kept } } as unknown as Job as never
  })
  const chooseThumb = vi.spyOn(api, 'chooseThumb').mockImplementation(async (_id, design) => {
    kept = { ...(kept as ExportThumbs), chosen: design }
    return { thumbs: kept }
  })
  return { thumbs, makeThumbs, chooseThumb }
}

const target = { exportId: 'ex_1', name: 'Launch talk' }
const open = () => render(<Thumbnails target={target} onClose={() => undefined} />)

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useThumbnails.setState({ target: null })
})

describe('Thumbnails (part 8b)', () => {
  it('says what it does before anything is made, with the AI picture priced on the space’s key, then makes them', async () => {
    const s = server()
    open()
    expect(await screen.findByText(/checked at the size people see it in a list/)).toBeTruthy()
    expect(screen.getByText(/cuts you out of it \(free/)).toBeTruthy()
    expect(screen.getByText(/about 6 cents on your space’s OpenAI key/)).toBeTruthy()
    expect(s.makeThumbs).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Make them' }))
    expect(await screen.findByRole('article', { name: 'You, cut out' })).toBeTruthy()
    expect(s.makeThumbs).toHaveBeenCalledWith('ex_1', { background: 'make' })
  })

  it('says why there can be no AI picture, and leaves it off', async () => {
    server({ picture: { why: 'This needs an OpenAI or Gemini key. Add one in Settings → AI.' } })
    open()
    const box = (await screen.findByRole('checkbox')) as HTMLInputElement
    expect(box.disabled).toBe(true)
    expect(screen.getByText(/\(This needs an OpenAI or Gemini key\. Add one in Settings → AI\)/)).toBeTruthy()
  })

  it('shows each design with its checks at list size, and makes the one picked the export’s thumbnail', async () => {
    const s = server({ thumbs: THUMBS })
    open()
    const cut = await screen.findByRole('article', { name: 'You, cut out' })
    expect(within(cut).getByText(/Readable in a list: words 11 px tall at 170 px wide, 7.4:1/)).toBeTruthy()
    // the design as it is, and beside it at the width it has in a list
    const small = cut.querySelector('.ps-th-small img') as HTMLImageElement
    expect(small.style.width).toBe('170px')
    expect(small.getAttribute('src')).toBe('/api/exports/ex_1/thumbs/design/cutout?v=1000')
    expect(within(cut).getByRole('img', { name: 'You, cut out: Nobody owns it' }).getAttribute('src')).toBe('/api/exports/ex_1/thumbs/design/cutout?v=1000')
    const brand = screen.getByRole('article', { name: 'Brand' })
    expect(within(brand).getByText(/where YouTube shows the video’s length/)).toBeTruthy()
    expect(within(brand).getByRole('link', { name: 'Download Brand' }).getAttribute('href')).toBe('/api/exports/ex_1/thumbs/design/brand?v=1000&download=1')
    // a design that passes is offered first-hand; the one that doesn't, plainly
    expect(within(cut).getByRole('button', { name: 'Use this one' }).className).toContain('primary')
    expect(within(brand).getByRole('button', { name: 'Use this one' }).className).not.toContain('primary')
    fireEvent.click(within(screen.getByRole('article', { name: 'Headline' })).getByRole('button', { name: 'Use this one' }))
    await waitFor(() => expect(within(screen.getByRole('article', { name: 'Headline' })).getByText('Your thumbnail')).toBeTruthy())
    expect(s.chooseThumb).toHaveBeenCalledWith('ex_1', 'headline')
    expect(within(screen.getByRole('article', { name: 'Headline' })).getByRole('button', { name: 'In use' })).toBeTruthy()
    expect(screen.getByText(/Words by your AI \(given your space’s 2 rules for posts\)/)).toBeTruthy()
  })

  it('draws again with another frame, a typed moment, or the person’s own words; new words from the AI on asking', async () => {
    const s = server({ thumbs: THUMBS })
    open()
    await screen.findByRole('article', { name: 'Brand' })
    // another of the frames: the same words are kept by the server, so only the frame is sent
    fireEvent.click(screen.getByRole('radio', { name: '0:30: Part way through' }))
    fireEvent.click(screen.getByRole('button', { name: /Draw them again/ }))
    await waitFor(() => expect(s.makeThumbs).toHaveBeenCalledTimes(1))
    expect(s.makeThumbs.mock.calls[0]).toEqual(['ex_1', { frameAt: 30, background: 'none' }])
    await screen.findByRole('article', { name: 'Brand' })
    // a moment typed wins over the frames; a bad time stops it
    fireEvent.change(screen.getByLabelText('Or another moment'), { target: { value: '1:5' } })
    expect(screen.getByText(/Write the time as m:ss/)).toBeTruthy()
    expect((screen.getByRole('button', { name: /Draw them again/ }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Or another moment'), { target: { value: '1:05' } })
    // words of their own, or one of the AI's other options
    fireEvent.click(screen.getByRole('button', { name: 'The real fix' }))
    expect((screen.getByLabelText('The words') as HTMLInputElement).value).toBe('The real fix')
    fireEvent.change(screen.getByLabelText('The words'), { target: { value: 'One' } })
    expect(screen.getByText('Use two to five words (these are 1).')).toBeTruthy()
    expect((screen.getByRole('button', { name: /Draw them again/ }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('The words'), { target: { value: '“Own the follow-up.”' } })
    fireEvent.click(screen.getByRole('button', { name: /Draw them again/ }))
    await waitFor(() => expect(s.makeThumbs).toHaveBeenCalledTimes(2))
    expect(s.makeThumbs.mock.calls[1]).toEqual(['ex_1', { frameAt: 65, words: 'Own the follow-up', background: 'none' }])
    await screen.findByRole('article', { name: 'Brand' })
    fireEvent.click(screen.getByRole('button', { name: /New words from your AI/ }))
    await waitFor(() => expect(s.makeThumbs).toHaveBeenCalledTimes(3))
    expect(s.makeThumbs.mock.calls[2][1]).toMatchObject({ newWords: true })
    expect(s.makeThumbs.mock.calls[2][1]).not.toHaveProperty('words')
  })

  it('keeps the AI picture there is unless another is asked for, and turns it off when unticked', async () => {
    const withBg = { ...THUMBS, background: { provider: 'openai' } }
    const s = server({ thumbs: withBg, made: withBg })
    open()
    await screen.findByRole('article', { name: 'Brand' })
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /Draw them again/ }))
    await waitFor(() => expect(s.makeThumbs).toHaveBeenCalledTimes(1))
    expect(s.makeThumbs.mock.calls[0][1]).toMatchObject({ background: 'keep' })
    await screen.findByRole('article', { name: 'Brand' })
    fireEvent.click(screen.getByRole('button', { name: /Another picture behind \(about 6 cents\)/ }))
    await waitFor(() => expect(s.makeThumbs).toHaveBeenCalledTimes(2))
    expect(s.makeThumbs.mock.calls[1][1]).toMatchObject({ background: 'make' })
    await screen.findByRole('article', { name: 'Brand' })
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: /Draw them again/ }))
    await waitFor(() => expect(s.makeThumbs).toHaveBeenCalledTimes(3))
    expect(s.makeThumbs.mock.calls[2][1]).toMatchObject({ background: 'none' })
  })

  it('says why when making them fails, and opens from anywhere under StrictMode', async () => {
    server()
    vi.spyOn(api, 'makeThumbs').mockRejectedValue(new Error('Too many AI requests right now'))
    render(
      <StrictMode>
        <ThumbnailsHost />
      </StrictMode>,
    )
    act(() => openThumbnails(target))
    fireEvent.click(await screen.findByRole('button', { name: 'Make them' }))
    expect(await screen.findByText('Too many AI requests right now')).toBeTruthy()
  })
})
