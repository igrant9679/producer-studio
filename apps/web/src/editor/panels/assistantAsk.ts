// A request another panel wrote for the AI assistant: it waits in the assistant's box for the person to read and send.
import { create } from 'zustand'

export const useAssistantAsk = create<{ text?: string }>(() => ({}))
