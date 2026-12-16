// Help that answers (roadmap step 23): finding a guide by the words a person would use, the page's own guides first,
// one guide's steps with the screen's names in bold, and the way to where the job starts.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GuideBrowser } from '../GuideBrowser'
import { GUIDES } from '../guides'
import { aboutPage, guidesFor, pageFirst, queryWords, searchGuides } from '../guideSearch'

afterEach(cleanup)

const titles = (q: string, desktop = false) => searchGuides(q, guidesFor(desktop)).map((g) => g.id)

describe('finding a guide', () => {
  it('finds the job from the words people type, ignoring "how do I"', () => {
    expect(queryWords('How do I make shorts?')).toEqual(['shorts'])
    expect(titles('how do I make shorts')[0]).toBe('shorts')
    expect(titles('subtitles')[0]).toBe('captions')
    expect(titles('caption')).toContain('captions') // a word's start finds it
    expect(titles('invite my team')[0]).toBe('team')
    expect(titles('spelling of names')[0]).toBe('transcript')
    expect(titles('send to publisher')[0]).toBe('ready-to-post')
    expect(titles('podcast')[0]).toBe('conversation')
    expect(titles('teleprompter')[0]).toBe('record-now')
    expect(titles('connect chatgpt')[0]).toBe('agents')
    expect(titles('dubbing spanish')[0]).toBe('languages')
    expect(titles('client approval')[0]).toBe('review')
  })

  it('finds nothing for words no guide has, and only what fits most of the words', () => {
    expect(titles('xylophone')).toEqual([])
    expect(titles('how do I')).toEqual([]) // only empty words
    // one stray word doesn't sink the search: "shorts" still found when the other word matches nothing
    expect(titles('shorts zebra')[0]).toBe('shorts')
  })

  it('offers web-only guides on the web only', () => {
    expect(titles('results views')).toContain('results')
    expect(titles('results views', true)).not.toContain('results')
    expect(guidesFor(true).some((g) => g.id === 'agents')).toBe(false)
  })

  it('knows which guides are about which page', () => {
    const g = GUIDES.find((x) => x.id === 'recipes')!
    expect(aboutPage(g, '/recipes')).toBe(true)
    expect(aboutPage(g, '/recipes?run=1')).toBe(true)
    expect(aboutPage(g, '/recipesx')).toBe(false)
    const home = GUIDES.find((x) => x.id === 'producer-ai')!
    expect(aboutPage(home, '/')).toBe(true)
    expect(aboutPage({ ...home, pages: ['/'] }, '/usage')).toBe(false) // '/' is Home only
    const { here, rest } = pageFirst('/edit/p_1', guidesFor(false))
    expect(here.map((x) => x.id)).toEqual(expect.arrayContaining(['transcript', 'captions', 'export', 'graphics']))
    expect(here.length + rest.length).toBe(guidesFor(false).length)
    expect(here.some((x) => rest.includes(x))).toBe(false)
  })
})

describe('the guides in Help', () => {
  it('lists this page’s guides first, then the rest', () => {
    render(<GuideBrowser page="/exports" desktop={false} />)
    const first = screen.getByRole('region', { name: 'For this page' })
    expect(within(first).getByText('Export your video and check it')).toBeTruthy()
    expect(within(first).getByText('Get it ready to post and send it to Publisher')).toBeTruthy()
    expect(within(first).queryByText('Edit a conversation or interview')).toBeNull()
    expect(within(screen.getByRole('region', { name: 'Everything else' })).getByText('Edit a conversation or interview')).toBeTruthy()
  })

  it('searches as you type, and says so when nothing matches', () => {
    render(<GuideBrowser page="/" desktop={false} />)
    const box = screen.getByRole('searchbox', { name: 'Search the guides' })
    fireEvent.change(box, { target: { value: 'shorts' } })
    const found = screen.getByRole('region', { name: 'Guides found' })
    expect(within(found).getAllByRole('button')[0].textContent).toContain('Make shorts from one recording')
    fireEvent.change(box, { target: { value: 'xylophone' } })
    expect(screen.getByRole('status').textContent).toContain('No guide matches “xylophone”')
    fireEvent.click(screen.getByRole('button', { name: 'Show all guides' }))
    expect((box as HTMLInputElement).value).toBe('')
    expect(screen.getByRole('region', { name: 'For this page' })).toBeTruthy()
  })

  it('opens a guide: its steps with the screen’s names in bold, what is good to know, and back', () => {
    render(<GuideBrowser page="/" desktop={false} />)
    fireEvent.click(screen.getByRole('button', { name: /Make shorts from one recording/ }))
    expect(screen.getByRole('heading', { name: 'Make shorts from one recording' })).toBeTruthy()
    const steps = screen.getAllByRole('listitem')
    expect(steps.length).toBeGreaterThanOrEqual(4)
    const bold = [...document.querySelectorAll('.help-ui')].map((b) => b.textContent)
    expect(bold).toEqual(expect.arrayContaining(['Create new', 'Make shorts from a recording']))
    expect(document.body.textContent).not.toContain('**')
    expect(screen.getByText('Good to know')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'All guides' }))
    expect(screen.getByRole('searchbox')).toBeTruthy()
  })

  it('opens on the guide it was asked for, and goes where the job starts', () => {
    const onGo = vi.fn()
    render(<GuideBrowser page="/" desktop={false} initial="recipes" onGo={onGo} />)
    expect(screen.getByRole('heading', { name: 'Edit many recordings the same way' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Open Recipes/ }))
    expect(onGo).toHaveBeenCalledWith('/recipes')
  })

  it('has no "go there" button without somewhere to go, and ignores a guide this edition hasn’t', () => {
    render(<GuideBrowser page="/" desktop initial="results" />)
    // Results is web-only: the desktop app opens on the list instead
    expect(screen.queryByRole('heading', { name: 'See how your videos did' })).toBeNull()
    expect(screen.getByRole('searchbox')).toBeTruthy()
    cleanup()
    render(<GuideBrowser page="/" desktop={false} initial="recipes" />)
    expect(screen.queryByRole('button', { name: /Open Recipes/ })).toBeNull()
  })
})
