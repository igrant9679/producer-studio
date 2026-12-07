// "Memory", part 4a: rules for the space in the browser. The rules page (who saved each, where it applies, switched
// off, edited and deleted only by an owner or whoever saved it), the Save box (the words as typed, "Word it as a
// rule", where it applies, a warning for a rule like one already there), and the assistant's offer, which saves
// nothing until it is pressed.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { addItem, createProject, createTextItem, type AssistantResult, type SpaceRule, type User, type Workspace } from '@producer/core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { rulesApi } from '../../lib/rulesApi'
import { useSession } from '../../lib/session'
import { AssistantPanel } from '../../editor/panels/AssistantPanel'
import { useEditor } from '../../editor/store'
import { RulesSettings } from '../rules/RulesSettings'
import { RulesFollowed, SaveRuleButton } from '../rules/SaveRule'
import { systemApi } from '../system'

const me: User = { id: 'u_me', email: 'sam@example.com', name: 'Sam', avatarColor: '#ffc24d', createdAt: 0 }
const crew: Workspace = { id: 'ws_crew', name: 'Edit crew', role: 'editor', personal: false, memberCount: 3 }
const review: Workspace = { id: 'ws_review', name: 'Client review', role: 'viewer', personal: false, memberCount: 3 }

const rule = (o: Partial<SpaceRule>): SpaceRule => ({ id: 'r1', text: 'Write short sentences without jargon.', where: 'everywhere', on: true, createdBy: 'u_me', createdByName: 'Sam', createdAt: Date.now() - 60_000, updatedAt: 0, ...o })

function inSpace(ws: Workspace) {
  useSession.setState({ status: 'ready', user: me, workspaces: [crew, review], workspaceId: ws.id })
}

beforeEach(() => {
  Element.prototype.scrollTo ??= () => undefined
  inSpace(crew)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Settings → Rules for the AI', { timeout: 20_000 }, () => {
  it('lists each rule with where, who and from where; mine can be switched off, edited and deleted, someone else’s not', async () => {
    const mine = rule({ from: { source: 'rewrite', projectName: 'Launch video' } })
    const theirs = rule({ id: 'r2', text: 'Never put a graphic over the logo in the corner.', where: 'graphics', createdBy: 'u_alex', createdByName: 'Alex' })
    vi.spyOn(rulesApi, 'list').mockResolvedValue({ rules: [mine, theirs], canAdd: true })
    const update = vi.spyOn(rulesApi, 'update').mockResolvedValue({ rule: { ...mine, on: false } })
    const remove = vi.spyOn(rulesApi, 'remove').mockResolvedValue({ ok: true })
    render(<MemoryRouter><RulesSettings /></MemoryRouter>)
    const row = (await screen.findByText(mine.text)).closest('li')!
    expect(row.textContent).toContain('Everywhere')
    expect(row.textContent).toContain('saved by Sam')
    expect(row.textContent).toContain('from the rewrite box, in Launch video')
    const other = screen.getByText(theirs.text).closest('li')!
    expect(other.textContent).toContain('Graphics')
    expect(other.textContent).toContain('saved by Alex')
    // someone else's rule: no edit or delete, the switch disabled
    expect(within(other).queryByRole('button', { name: /Edit:/ })).toBeNull()
    expect((within(other).getByRole('switch') as HTMLButtonElement).disabled).toBe(true)
    // mine: switched off
    await act(async () => fireEvent.click(within(row).getByRole('switch')))
    expect(update).toHaveBeenCalledWith('ws_crew', 'r1', { on: false })
    expect((await screen.findByText(mine.text)).closest('li')!.className).toContain('off')
    // and deleted, after a confirmation
    fireEvent.click(within(screen.getByText(mine.text).closest('li')!).getByRole('button', { name: /Delete:/ }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete' })))
    expect(remove).toHaveBeenCalledWith('ws_crew', 'r1')
    await waitFor(() => expect(screen.queryByText(mine.text)).toBeNull())
    expect(screen.getByText(/1 of 30 rules/)).toBeTruthy()
  })

  it('adds a rule with where it applies, warns when it looks like one already there; an owner changes anyone’s', async () => {
    useSession.setState({ workspaces: [{ ...crew, role: 'owner' }, review] })
    const theirs = rule({ createdBy: 'u_alex', createdByName: 'Alex' })
    vi.spyOn(rulesApi, 'list').mockResolvedValue({ rules: [theirs], canAdd: true })
    const add = vi.spyOn(rulesApi, 'add').mockResolvedValue({ rule: rule({ id: 'r9', text: 'Cut every “basically”.', where: 'cutting' }) })
    render(<MemoryRouter><RulesSettings /></MemoryRouter>)
    const other = (await screen.findByText(theirs.text)).closest('li')!
    expect(within(other).getByRole('button', { name: /Edit:/ })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Add a rule'), { target: { value: 'No jargon, short sentences' } })
    expect(screen.getByText(/looks like a rule the space already has/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Add a rule'), { target: { value: 'Cut every “basically”.' } })
    expect(screen.queryByText(/looks like a rule the space already has/)).toBeNull()
    fireEvent.click(screen.getAllByRole('radio', { name: 'Cutting recordings' }).at(-1)!)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Add the rule/ })))
    expect(add).toHaveBeenCalledWith('ws_crew', { text: 'Cut every “basically”.', where: 'cutting', from: { source: 'settings' } })
    expect(await screen.findByText('Cut every “basically”.')).toBeTruthy()
  })

  it('a viewer reads the rules and can’t add one', async () => {
    inSpace(review)
    vi.spyOn(rulesApi, 'list').mockResolvedValue({ rules: [rule({ createdBy: 'u_alex', createdByName: 'Alex' })], canAdd: false })
    render(<MemoryRouter><RulesSettings /></MemoryRouter>)
    expect(await screen.findByText('Write short sentences without jargon.')).toBeTruthy()
    expect(screen.queryByLabelText('Add a rule')).toBeNull()
  })
})

describe('Save as a rule', { timeout: 20_000 }, () => {
  it('holds the words as typed, words them as a rule, saves with where it applies and says so', async () => {
    vi.spyOn(rulesApi, 'list').mockResolvedValue({ rules: [], canAdd: true })
    const word = vi.spyOn(rulesApi, 'word').mockResolvedValue({ text: 'Write short sentences without jargon.' })
    const add = vi.spyOn(rulesApi, 'add').mockResolvedValue({ rule: rule({}) })
    render(<MemoryRouter><SaveRuleButton text="make it punchier, no jargon" where="writing" from={{ source: 'rewrite', projectName: 'Launch video' }} /></MemoryRouter>)
    fireEvent.click(screen.getByRole('button', { name: /Save as a rule/ }))
    const box = screen.getByLabelText('The rule') as HTMLTextAreaElement
    expect(box.value).toBe('make it punchier, no jargon')
    expect(screen.getByRole('radio', { name: 'Writing' }).getAttribute('aria-checked')).toBe('true')
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Word it as a rule/ })))
    expect(word).toHaveBeenCalledWith('ws_crew', 'make it punchier, no jargon')
    expect(box.value).toBe('Write short sentences without jargon.')
    fireEvent.click(screen.getByRole('radio', { name: 'Everywhere' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Save the rule/ })))
    expect(add).toHaveBeenCalledWith('ws_crew', { text: 'Write short sentences without jargon.', where: 'everywhere', from: { source: 'rewrite', projectName: 'Launch video' } })
    expect(screen.getByText(/Every AI in this space follows it from now on/)).toBeTruthy()
  })

  it('is not offered to a viewer; "Followed this space’s N rules" only when there were some', () => {
    inSpace(review)
    render(
      <MemoryRouter>
        <SaveRuleButton text="no jargon" from={{ source: 'brief' }} />
        <RulesFollowed n={0} />
        <RulesFollowed n={3} />
      </MemoryRouter>,
    )
    expect(screen.queryByRole('button', { name: /Save as a rule/ })).toBeNull()
    expect(screen.getAllByText(/Followed this space/)).toHaveLength(1)
    expect(screen.getByText(/Followed this space’s 3 rules/).closest('a')!.getAttribute('href')).toBe('/settings#rules')
  })
})

describe('the writer says how many rules it followed', () => {
  it('reads the count from the end of the stream', async () => {
    const body = ['event: delta', 'data: {"text":"Short."}', '', 'event: done', 'data: {"text":"Short.","rules":2}', '', ''].join('\n')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }))
    const words: string[] = []
    const out = await api.write({ kind: 'rewrite', prompt: 'no jargon', workspaceId: 'ws_crew' }, (d) => words.push(d))
    expect(words).toEqual(['Short.'])
    expect(out).toEqual({ rules: 2 })
  })
})

describe('the assistant’s offer of a rule', { timeout: 20_000 }, () => {
  it('comes back as a card; nothing is saved until it is pressed; then it says it is saved', async () => {
    vi.spyOn(systemApi, 'aiSettings').mockRejectedValue(new Error('no settings in tests'))
    const p = addItem(createProject({ id: 'p_rules', name: 'Launch video' }), createTextItem(0, 'heading', { id: 'title', duration: 2 }))
    useEditor.getState().load({ project: p, version: 1, projectId: 'p_rules', demo: false, workspaceId: 'ws_crew' })
    vi.spyOn(rulesApi, 'list').mockResolvedValue({ rules: [], canAdd: true })
    const add = vi.spyOn(rulesApi, 'add').mockResolvedValue({ rule: rule({ text: 'Always write the product as Data 360.' }) })
    const result: AssistantResult = { text: 'Press the card to keep it.', changes: [], offers: [{ text: 'Always write the product as Data 360.', where: 'writing' }], rules: 2 }
    vi.spyOn(api, 'assistant').mockResolvedValue(result)
    render(<MemoryRouter><AssistantPanel /></MemoryRouter>)
    fireEvent.change(screen.getByPlaceholderText(/Split at the playhead/), { target: { value: 'Remember: our product is Data 360' } })
    await act(async () => fireEvent.submit(screen.getByPlaceholderText(/Split at the playhead/).closest('form')!))
    const card = await screen.findByRole('button', { name: /Save as a rule: Always write the product as Data 360\./ })
    expect(screen.getByText(/Followed this space’s 2 rules/)).toBeTruthy()
    expect(add).not.toHaveBeenCalled()
    fireEvent.click(card)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Save the rule/ })))
    expect(add).toHaveBeenCalledWith('ws_crew', { text: 'Always write the product as Data 360.', where: 'writing', from: { source: 'assistant', projectId: 'p_rules', projectName: 'Launch video' } })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.getByText('Saved as a rule: Always write the product as Data 360.')).toBeTruthy()
    // what the person typed can be saved too
    expect(screen.getAllByRole('button', { name: /^Save as a rule$/ }).length).toBeGreaterThan(0)
  })
})
