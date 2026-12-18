import { createContext } from 'react'

// The session the chat shows: its media parts load its kept media, its notices act on it.
export const MediaSession = createContext<string | null>(null)
