import { describe, expect, it } from 'vitest'
import { problemLines, problemText, problemTitle, projectOfPage, type ProblemReport } from './problem'

const report: ProblemReport = {
  text: 'It stopped.\nTwice.',
  page: '/jobs',
  version: '0.11.0 (index-abc)',
  app: 'web',
  browser: 'Chrome 141 on Windows',
  space: 'Northwind',
  workspaceId: 'ws_1',
  job: { id: 'job_1', what: 'Rendering export', error: 'The export failed on the server.' },
  openProjectId: 'prj_1',
}

describe('a problem report', () => {
  it('says everything it sends, with no ids among it', () => {
    expect(problemLines(report)).toEqual([
      { label: 'What failed', text: 'Rendering export' },
      { label: 'The reason given', text: 'The export failed on the server.' },
      { label: 'Space', text: 'Northwind' },
      { label: 'Page', text: '/jobs' },
      { label: 'Producer', text: '0.11.0 (index-abc), the website' },
      { label: 'Browser', text: 'Chrome 141 on Windows' },
    ])
    expect(problemLines({ page: '/', version: '0.11.0', app: 'desktop', browser: 'Chrome 141 on Windows' }).map((l) => l.text)).toEqual(['/', '0.11.0, the Windows app', 'Chrome 141 on Windows'])
    expect(problemText(report)).toMatch(/^It stopped\.\nTwice\.\n\nWhat failed: Rendering export\n/)
    expect(problemText(report)).not.toMatch(/ws_1|job_1|prj_1/)
  })

  it('has a one-line title', () => {
    expect(problemTitle(report.text)).toBe('It stopped. Twice.')
    expect(problemTitle('word '.repeat(40))).toHaveLength(70)
  })

  it('knows which project a page is about', () => {
    expect(projectOfPage('/edit/prj_1')).toBe('prj_1')
    expect(projectOfPage('/producer/prj_1?step=review')).toBe('prj_1')
    for (const p of ['/edit/demo', '/producer/new', '/producer', '/library', '/']) expect(projectOfPage(p)).toBeUndefined()
  })
})
