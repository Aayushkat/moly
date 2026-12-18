import { createContext } from 'react'

// The session whose kept media the chat's media parts load.
export const MediaSession = createContext<string | null>(null)
