// Asking for Help from anywhere (the command palette): which guide to open. The shell's Layout opens Help when `ask`
// changes; Help reads `guide` once when it opens.
import { create } from 'zustand'

export const useHelp = create<{ ask: number; guide?: string }>(() => ({ ask: 0 }))

/** Open Help, on one guide when given. */
export const openHelp = (guide?: string) => useHelp.setState((s) => ({ ask: s.ask + 1, guide }))

/** The guide Help was asked to open (read it when Help opens; `forgetAskedGuide` once it is open). */
export const askedGuide = () => useHelp.getState().guide

/** Done with the guide asked for, so Help opened another way starts on the list. */
export const forgetAskedGuide = () => useHelp.setState({ guide: undefined })
