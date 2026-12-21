// Settings → Agents in the desktop app (roadmap step 35a): AI apps connect to the website, so the app says so and opens
// Settings → Agents there; an unlinked computer is told to link first.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DesktopAgents } from '../pages/SettingsPage'
import { useSystem } from '../system'

afterEach(() => {
  cleanup()
  useSystem.setState({ sync: undefined })
  delete (window as { producerDesktop?: unknown }).producerDesktop
})

describe('Settings → Agents in the desktop app (step 35a)', () => {
  it('opens Settings → Agents on the linked website', () => {
    const openExternal = vi.fn(async () => true)
    ;(window as { producerDesktop?: unknown }).producerDesktop = { version: '0.11.0', platform: 'win32', openExternal }
    useSystem.setState({ sync: { linked: true, cloudUrl: 'https://producerstudio.app/' } as never })
    render(<DesktopAgents />)
    expect(screen.getByText(/connect to Producer on the website, not to this computer/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Open Settings → Agents on the website/ }))
    expect(openExternal).toHaveBeenCalledWith('https://producerstudio.app/settings#agents')
  })

  it('asks an unlinked computer to link first', () => {
    useSystem.setState({ sync: { linked: false } as never })
    render(<DesktopAgents />)
    expect(screen.queryByRole('button', { name: /Open Settings → Agents/ })).toBeNull()
    expect(screen.getByText(/Link this computer to your account first/)).toBeTruthy()
  })
})
