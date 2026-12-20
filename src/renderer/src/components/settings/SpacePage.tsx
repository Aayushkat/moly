import { resolveIdentity } from '../../../../shared/overrides'
import { SPACE_NAME_MAX_CHARS, type SpaceLookValue } from '../../../../shared/space-look'
import type { AppState, Space } from '../../../../shared/types'
import { settingsTitle } from '../../settings-scope'
import { run } from '../../store'
import { t } from '../../strings/t'
import { DeleteSpaceButton } from '../DeleteSpaceButton'
import { NameInput } from '../NameInput'
import { Page } from '../Page'
import { PermissionModePicker } from '../PermissionModePicker'
import { Row, RowGroup } from '../SettingRows'
import { SpaceAccounts } from '../SpaceAccounts'
import { SpaceCommits } from '../SpaceCommits'
import { SpaceColorPicker, SpaceIconPicker } from '../SpaceLook'
import { SpaceIsolationSection } from '../SpaceIsolationSection'
import { SpaceTools } from '../SpaceTools'

function SpaceNameAndLook({ space }: { space: Space }): React.JSX.Element {
  const changeLook = (patch: Partial<SpaceLookValue>): void =>
    run(window.moly.updateSpace(space.id, patch))
  return (
    <RowGroup>
      <Row name={t('space.name')}>
        <NameInput
          label={t('space.name')}
          saved={space.name}
          maxLength={SPACE_NAME_MAX_CHARS}
          onSave={(name) => run(window.moly.updateSpace(space.id, { name }))}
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
