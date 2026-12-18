import { useEffect, useState } from 'react'
import { messageOf } from '../../../shared/errors'
import { useMoly } from '../store'
import { plural, t } from '../strings/t'

export function InstalledVersion(): React.JSX.Element | null {
  const [available, setAvailable] = useState(false)
  const [updateTasks, setUpdateTasks] = useState<number | null>(null)
  const [restarting, setRestarting] = useState<'restart' | 'quit' | null>(null)
  useEffect(() => {
    let active = true
    let observedBuild = false
    let observedUpdate = false
    const off = window.moly.onEvent((event) => {
      if (event.type === 'restart-state') setRestarting(event.running)
      if (event.type === 'installed-build') {
        observedBuild = true
        setAvailable(event.available)
      }
      if (event.type === 'update-ready') {
        observedUpdate = true
        setUpdateTasks(event.tasks)
      }
    })
    const failed = (error: unknown): void => {
      if (active) useMoly.setState({ appError: messageOf(error) })
    }
    void window.moly.installedVersion().then((value) => {
      if (active && !observedBuild) setAvailable(value)
    }, failed)
    void window.moly.readyUpdateTasks().then((value) => {
      if (active && !observedUpdate) setUpdateTasks(value)
    }, failed)
    return () => {
      active = false
      off()
    }
  }, [])
  if (!available && updateTasks === null) return null
  return (
    <aside
      className="flex shrink-0 items-center gap-2 border-b border-line py-2 pl-6 pr-5 text-xs"
      role="status"
    >
      {available && <span>{t('quit.installed')}</span>}
      {updateTasks !== null && (
        <span className="badge">{plural('orchestrator.selfUpdate.ready', updateTasks)}</span>
      )}
      <button
        type="button"
        className="btn btn-ghost"
        disabled={restarting !== null}
        onClick={() => {
          void window.moly
            .softRestart()
            .catch((error: unknown) => useMoly.setState({ appError: messageOf(error) }))
        }}
      >
        {restarting === 'quit'
          ? t('restart.quitting')
          : restarting
            ? t('restart.restarting')
            : t(updateTasks === null ? 'quit.restart' : 'quit.restartNow')}
      </button>
    </aside>
  )
}
