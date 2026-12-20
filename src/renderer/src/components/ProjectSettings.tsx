import { LocalMergePicker, MergePolicyPicker } from './ExecutionSettings'
import { ErrorBanner } from './ErrorBanner'
import { NameInput } from './NameInput'
import { Row, RowGroup } from './SettingRows'
import { Section } from './Section'
import { useLoaded } from './skills/hooks'
import { run } from '../store'
import { t } from '../strings/t'
import { hasOrchestrator, projectLocalMerge } from '../../../shared/local-merge'
import {
  PROJECT_NAME_MAX_CHARS,
  type AppState,
  type Project,
  type Space
} from '../../../shared/types'
import { IdentityEditor } from './IdentityEditor'
import { McpAssignments } from './McpAssignments'
import { ProjectSecrets } from './ProjectSecrets'

export function ProjectSettings({
  state,
  project,
  space
}: {
  state: AppState
  project: Project
  space: Space
}): React.JSX.Element {
  return (
    <>
      <RowGroup>
        <Row name={t('project.shownName')} line={t('project.shownNameLine')}>
          <NameInput
            label={t('project.shownName')}
            saved={project.name}
            maxLength={PROJECT_NAME_MAX_CHARS}
            onSave={(name) => run(window.moly.renameProject(project.id, name))}
          />
        </Row>
      </RowGroup>
      <IdentityEditor state={state} project={project} space={space} />
      <McpAssignments state={state} space={space} project={project} />
      <ProjectSecrets key={project.id} project={project} />
      <MergeSection state={state} project={project} />
    </>
  )
}

function MergeSection({
  state,
  project
}: {
  state: AppState
  project: Project
}): React.JSX.Element {
  const remote = useLoaded(
    () => window.moly.projectHasRemote(project.id),
    [project.id],
    'execution.remoteFailed'
  )
  const local = remote.value === false
  return (
    <Section
      title={t('execution.merge')}
      lead={local ? t('execution.localHint', { path: project.repoPath }) : undefined}
    >
      {remote.error && <ErrorBanner message={remote.error} onRetry={remote.reload} />}
      {remote.value === true && (
        <MergePolicyPicker
          inheritedPolicy={state.settings.mergePolicy}
          value={project.overrides.mergePolicy ?? null}
          onChange={(mergePolicy) =>
            run(window.moly.updateProjectOverrides(project.id, { mergePolicy }))
          }
        />
      )}
      {local && (
        <LocalMergePicker
          value={projectLocalMerge(state, project.id)}
          hasOrchestrator={hasOrchestrator(state, project.id)}
          onChange={(localMerge) =>
            run(window.moly.updateProjectOverrides(project.id, { localMerge }))
          }
        />
      )}
    </Section>
  )
}
