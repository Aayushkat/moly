import { useState } from 'react'
import { resolveIdentity } from '../../../../shared/overrides'
import { SPACE_NAME_MAX_CHARS, type SpaceLookValue } from '../../../../shared/space-look'
import type { AppState, Space } from '../../../../shared/types'
import { settingsTitle } from '../../settings-scope'
import { run } from '../../store'
import { t } from '../../strings/t'
import { DeleteSpaceButton } from '../DeleteSpaceButton'
import { Page } from '../Page'
import { PermissionModePicker } from '../PermissionModePicker'
import { Row, RowGroup } from '../SettingRows'
import { SpaceAccounts } from '../SpaceAccounts'
import { SpaceCommits } from '../SpaceCommits'
import { SpaceColorPicker, SpaceIconPicker } from '../SpaceLook'
import { SpaceIsolationSection } from '../SpaceIsolationSection'
import { SpaceTools } from '../SpaceTools'

function SpaceNameAndLook({ space }: { space: Space }): React.JSX.Element {
  const [draft, setDraft] = useState({ id: space.id, saved: space.name, name: space.name })
  if (draft.id !== space.id || draft.saved !== space.name)
    setDraft({ id: space.id, saved: space.name, name: space.name })
  const saveName = (): void => {
    const name = draft.name.trim()
    setDraft({ id: space.id, saved: space.name, name: name || space.name })
    if (name && name !== space.name) run(window.moly.updateSpace(space.id, { name }))
  }
  const changeLook = (patch: Partial<SpaceLookValue>): void =>
    run(window.moly.updateSpace(space.id, patch))
  return (
    <RowGroup>
      <Row name={t('space.name')}>
        <input
          className="input w-56"
          aria-label={t('space.name')}
          value={draft.name}
          maxLength={SPACE_NAME_MAX_CHARS}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          onBlur={saveName}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              event.currentTarget.blur()
            }
          }}
        />
      </Row>
      <Row name={t('space.icon')}>
        <SpaceIconPicker value={space} onChange={changeLook} />
      </Row>
      <Row name={t('space.color')}>
        <SpaceColorPicker value={space} onChange={changeLook} />
      </Row>
    </RowGroup>
  )
}

export function SpacePage({ state, space }: { state: AppState; space: Space }): React.JSX.Element {
  return (
    <Page title={settingsTitle({ kind: 'space', space })}>
      <SpaceNameAndLook space={space} />
      <PermissionModePicker
        value={space.permissionPolicy}
        identities={[
          space.identity,
          ...state.projects
            .filter(({ spaceId }) => spaceId === space.id)
            .map((project) => resolveIdentity(space, project))
        ]}
        onSelect={(permissionPolicy) =>
          run(window.moly.updateSpace(space.id, { permissionPolicy }))
        }
      />
      <SpaceAccounts state={state} space={space} />
      <SpaceCommits space={space} />
      <SpaceTools state={state} space={space} />
      <SpaceIsolationSection state={state} space={space} />
      <DeleteSpaceButton state={state} space={space} />
    </Page>
  )
}
