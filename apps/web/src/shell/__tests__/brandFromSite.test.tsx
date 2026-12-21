// Brand kit → Fill in from your website (step 34): the reading is only a suggestion. What is ticked goes into the kit on
// screen, nothing is saved until Save changes, the logo is uploaded only when it is wanted, and closing the box stops it.
import type { BrandKitDoc, Job, SiteBrand, Workspace } from '@producer/core'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpError, api } from '../../lib/api'
import { brandApi } from '../../lib/brandApi'
import { rulesApi } from '../../lib/rulesApi'
import { useSession } from '../../lib/session'
import BrandPage from '../pages/BrandPage'

vi.setConfig({ testTimeout: 30_000 })

const team: Workspace = { id: 'ws_team', name: 'Northwind', role: 'editor', personal: false, memberCount: 3 }
const kit: BrandKitDoc = { name: 'Northwind', colors: ['#123456', '#abcdef'], fonts: { headline: 'Montserrat', body: 'Inter' }, captionPreset: 'clean', voice: 'am_eric' }
const brand: SiteBrand = {
  url: 'https://acme.example/',
  title: 'Acme Tools',
  name: { value: 'Acme Tools', from: 'site' },
  colours: [
    { hex: '#0b3d91', role: 'main', places: ['buttons', 'links'] },
    { hex: '#ffb400', role: 'accent', places: ['logo'] },
    { hex: '#ffffff', role: 'words', places: [] },
  ],
  fonts: { headline: { site: 'Poppins', use: 'Poppins', same: true }, body: { site: 'Proxima Nova', use: 'Montserrat', same: false } },
  logo: { from: 'logo', width: 800, height: 200, on: '#0b3d91' },
  tone: { rule: 'Write short, warm sentences.', example: 'You send the invoice.' },
}
const job = (p: Partial<Job<SiteBrand>>) => ({ id: 'job_1', kind: 'brand.site', status: 'queued', progress: 0, createdAt: 1, updatedAt: 1, ...p }) as Job<SiteBrand>

beforeEach(() => {
  useSession.setState({ status: 'ready', workspaces: [team], workspaceId: team.id })
  vi.spyOn(api, 'voices').mockResolvedValue([])
  vi.spyOn(api, 'brand').mockResolvedValue(kit)
  vi.spyOn(brandApi, 'kits').mockRejectedValue(new HttpError(404, { error: 'Not found' }))
  vi.spyOn(brandApi, 'fonts').mockResolvedValue([])
  vi.spyOn(rulesApi, 'list').mockResolvedValue({ rules: [], canAdd: true } as never)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const page = () => render(<MemoryRouter><BrandPage /></MemoryRouter>)
async function open() {
  page()
  fireEvent.click(await screen.findByRole('button', { name: 'Fill in from your website' }))
  return screen.findByRole('dialog', { name: 'Fill in from your website' })
}
async function read(url = 'acme.example') {
  fireEvent.change(screen.getByLabelText('Your website’s address'), { target: { value: url } })
  fireEvent.click(screen.getByRole('button', { name: 'Read the website' }))
}

describe('Fill in from your website', () => {
  it('shows each value with where it came from, fills in only what is ticked, and saves nothing itself', async () => {
    const readSite = vi.spyOn(brandApi, 'readSite').mockResolvedValue(job({}))
    vi.spyOn(api, 'job').mockResolvedValue(job({ status: 'done', result: brand }) as never)
    const upload = vi.spyOn(api, 'upload').mockResolvedValue({ asset: { id: 'as_new' } } as never)
    const save = vi.spyOn(api, 'saveBrand').mockImplementation(async (_w, d) => d)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['png']), { status: 200 })))
    await open()
    await read()
    const box = await screen.findByRole('dialog', { name: 'What the website shows' })
    expect(readSite).toHaveBeenCalledWith('ws_team', 'acme.example', true)
    expect(within(box).getByRole('group', { name: 'Brand name' }).textContent).toMatch(/Acme Tools.*what the site calls itself.*Now: Northwind/)
    const colours = within(box).getByRole('group', { name: 'Colours' })
    expect(colours.textContent).toMatch(/#0b3d91.*from its buttons and its links/)
    expect(colours.textContent).toMatch(/#ffffff.*not on the page/)
    expect(within(box).getByRole('group', { name: 'Body font' }).textContent).toMatch(/Montserrat.*uses Proxima Nova, which Producer doesn’t have/)
    expect(box.textContent).toMatch(/licensed to that website/)
    fireEvent.click(within(box).getByRole('checkbox', { name: 'Brand name' }))
    expect(upload).not.toHaveBeenCalled()
    fireEvent.click(within(box).getByRole('button', { name: 'Fill in the kit' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect((screen.getByLabelText('Brand name') as HTMLInputElement).value).toBe('Northwind')
    expect((screen.getByLabelText('Hex for colour 1') as HTMLInputElement).value).toBe('#0b3d91')
    expect(upload.mock.calls[0][1].name).toBe('Acme Tools logo.png')
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith('ws_team', { ...kit, colors: ['#0b3d91', '#ffb400', '#ffffff'], fonts: { headline: 'Poppins', body: 'Montserrat' }, logoAssetId: 'as_new' }))
  })

  it('without the logo ticked nothing is uploaded; without the AI ticked it isn’t asked', async () => {
    const readSite = vi.spyOn(brandApi, 'readSite').mockResolvedValue(job({}))
    vi.spyOn(api, 'job').mockResolvedValue(job({ status: 'done', result: { ...brand, tone: undefined } }) as never)
    const upload = vi.spyOn(api, 'upload')
    await open()
    fireEvent.click(screen.getByRole('checkbox', { name: /Also say how it talks/ }))
    await read()
    const box = await screen.findByRole('dialog', { name: 'What the website shows' })
    expect(readSite).toHaveBeenCalledWith('ws_team', 'acme.example', false)
    expect(within(box).queryByRole('group', { name: 'How it talks' })).toBeNull()
    // another colour made the main one: the rest arranged again for it
    fireEvent.click(within(box).getByRole('button', { name: 'Make #ffb400 the main colour' }))
    expect(within(box).getByRole('group', { name: 'Colours' }).textContent).toMatch(/Main #ffb400/)
    fireEvent.click(within(box).getByRole('checkbox', { name: 'Logo' }))
    fireEvent.click(within(box).getByRole('button', { name: 'Fill in the kit' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(upload).not.toHaveBeenCalled()
    expect((screen.getByLabelText('Hex for colour 1') as HTMLInputElement).value).toBe('#ffb400')
  })

  it('how it talks is kept as a rule for the writing, not in the kit', async () => {
    vi.spyOn(brandApi, 'readSite').mockResolvedValue(job({}))
    vi.spyOn(api, 'job').mockResolvedValue(job({ status: 'done', result: brand }) as never)
    const add = vi.spyOn(rulesApi, 'add').mockResolvedValue({ rule: { id: 'r1' } } as never)
    await open()
    await read()
    const box = await screen.findByRole('dialog', { name: 'What the website shows' })
    const tone = within(box).getByRole('group', { name: 'How it talks' })
    expect(tone.textContent).toMatch(/Write short, warm sentences\..*You send the invoice\./)
    fireEvent.click(within(tone).getByRole('button', { name: 'Save as a rule' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Save the rule' }))
    await waitFor(() => expect(add).toHaveBeenCalledWith('ws_team', { text: 'Write short, warm sentences.', where: 'writing', from: { source: 'website' } }))
  })

  it('a page that can’t be read says why and can be tried again; closing the box stops a reading', async () => {
    vi.spyOn(brandApi, 'readSite').mockRejectedValueOnce(new HttpError(400, { error: 'That address isn’t on the public internet.' })).mockResolvedValue(job({}))
    vi.spyOn(api, 'job').mockResolvedValue(job({ status: 'running', message: 'Reading its colours and fonts' }) as never)
    const cancel = vi.spyOn(api, 'cancelJob').mockResolvedValue(job({ status: 'cancelled' }) as never)
    await open()
    await read('10.0.0.1')
    expect((await screen.findByRole('alert')).textContent).toMatch(/isn’t on the public internet/)
    await read()
    expect(await screen.findByText(/Reading its colours and fonts/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(cancel).toHaveBeenCalledWith('job_1'))
  })

  it('isn’t offered to someone who can only look', async () => {
    useSession.setState({ workspaces: [{ ...team, role: 'viewer' }] })
    page()
    await screen.findByLabelText('Brand name')
    expect(screen.queryByRole('button', { name: 'Fill in from your website' })).toBeNull()
  })
})
