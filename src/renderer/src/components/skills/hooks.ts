import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type DependencyList,
  type Dispatch,
  type RefObject,
  type SetStateAction,
  type SyntheticEvent
} from 'react'
import type { MolyEvent, SkillFlow, SkillUsage } from '../../../../shared/types'
import { failure } from '../../format'
import { useMoly } from '../../store'
import { t, type StringKey } from '../../strings/t'

export type Action = {
  busy: boolean
  error: string | null
  setError: Dispatch<SetStateAction<string | null>>
  run: <T>(work: () => Promise<T>, fallbackKey: StringKey) => Promise<T | undefined>
}

export function useAction(): Action {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function run<T>(work: () => Promise<T>, fallbackKey: StringKey): Promise<T | undefined> {
    setBusy(true)
    setError(null)
    try {
      return await work()
    } catch (error) {
      setError(failure(error, t(fallbackKey)))
      return undefined
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, setError, run }
}

export function useModal(
  onClose: () => void,
  busy: boolean
): {
  ref: RefObject<HTMLDialogElement | null>
  onCancel: (event: SyntheticEvent<HTMLDialogElement>) => void
} {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const trigger = document.activeElement
    ref.current?.showModal()
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  }, [])
  return {
    ref,
    // React bubbles cancel through the component tree, so a nested dialog must not close its parent.
    onCancel: (event) => {
      event.preventDefault()
      event.stopPropagation()
      if (!busy) onClose()
    }
  }
}

export function useSkillFlows(): ReturnType<typeof useLoaded<SkillFlow[]>> {
  return useLoaded(
    async () => (await window.moly.readSkills()).skillFlows,
    [],
    'skillFlows.loadFailed'
  )
}

export function useLoaded<T>(
  read: () => Promise<T>,
  deps: DependencyList,
  fallbackKey: StringKey,
  onEvent?: (event: MolyEvent, loaded: { set: (value: T) => void; reload: () => void }) => void
): { value: T | null; error: string | null; reload: () => void; set: (value: T) => void } {
  const [value, setValue] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const latest = useRef(0)
  const reload = useCallback(() => {
    setError(null)
    setRevision((value) => value + 1)
  }, [])
  const set = useCallback((next: T) => {
    latest.current++
    setValue(next)
    setError(null)
  }, [])
  const listens = onEvent !== undefined
  const handle = useEffectEvent((event: MolyEvent) => onEvent?.(event, { set, reload }))
  useEffect(() => (listens ? window.moly.onEvent((event) => handle(event)) : undefined), [listens])
  useEffect(() => {
    const id = ++latest.current
    read().then(
      (next) => {
        if (id !== latest.current) return
        setValue(next)
        setError(null)
      },
      (error: unknown) => {
        if (id === latest.current) setError(failure(error, t(fallbackKey)))
      }
    )
    // read is a fresh closure each render; deps name what it reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, revision])
  return { value, error, reload, set }
}

export interface SkillUsageState {
  usage: SkillUsage | null
  reading: boolean
  error: string | null
}

// Shows the last index at once and keeps it current; only the first full read of Claude history is
// announced as reading.
export function useSkillUsage(): SkillUsageState {
  const [usage, setUsage] = useState<SkillUsage | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const cached = await window.moly.readSkillUsageCache()
        if (!active) return
        if (cached === null) setReading(true)
        else setUsage(cached)
        const fresh = await window.moly.refreshSkillUsage()
        if (active) setUsage(fresh)
      } catch (error) {
        if (active) setError(failure(error, t('skills.historyFailed')))
      } finally {
        if (active) setReading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [])
  return { usage, reading, error }
}

// Scrolls to the section a link asked the page for, once, then forgets it.
export function useSkillsSection(): void {
  const section = useMoly((store) => store.skillsSection)
  useEffect(() => {
    if (!section) return
    document.getElementById(section)?.scrollIntoView()
    useMoly.setState({ skillsSection: null })
  }, [section])
}
