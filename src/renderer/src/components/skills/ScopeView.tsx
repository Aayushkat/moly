import { useEffect, useState } from 'react'
import { ChevronRight, Download, Info } from 'lucide-react'
import {
  type AgentKind,
  type SkillPreset,
  type LibrarySkill,
  type SkillsScope
} from '../../../../shared/types'
import { plural, t } from '../../strings/t'
import { NEW_SKILLS_SECTION, openSettings, useMoly } from '../../store'
import { ErrorBanner } from '../ErrorBanner'
import { AgentLogo } from '../AgentLogo'
import { usePlacement } from './use-placement'
import { AdoptAllDialog } from './AdoptAllDialog'
import { planAdoptAll } from './adopt-all'
import { PlacementDecision } from './PlacementDecision'
import { PresetPill } from './PresetApply'
import { SessionNote } from './SessionNote'
import {
  presetCount,
  presetTotal,
  managed,
  managedNames,
  isSharedSpace,
  onlyAgent,
  sameSkillCount,
  switchTargets,
  togglePlan
} from './view-model'

export function ScopeView({
  scope,
  presets,
  applyPreset,
  scopes,
  skills,
  refresh,
  refuseTooBig,
  openBase,
  openDetail
}: {
  scope: SkillsScope
  presets: SkillPreset[]
  applyPreset: (preset: SkillPreset) => void
  scopes: SkillsScope[]
  skills: LibrarySkill[]
  refresh: () => Promise<void>
  refuseTooBig: (name: string) => boolean
  openDetail: (name: string) => void
  openBase: () => void
}): React.JSX.Element {
  const placement = usePlacement(refresh)
  const [adoptingAll, setAdoptingAll] = useState(false)
  const library = new Set(skills.map((skill) => skill.name))
  const everywhere = scopes.flatMap(({ targets }) => targets)
  // A project's own folders hold the skills written for it, listed on its place page instead.
  const offered = scope.targets.map((target) => ({
    ...target,
    foreign: scope.scope.kind === 'project' ? [] : target.foreign
  }))
  const canAddAll = planAdoptAll(offered, library, everywhere).add.length >= 2
  const { adopt, busy, error, notice, decision, change, toggle } = placement
  const section = useMoly((store) => store.skillsSection)
  useEffect(() => {
    if (!section) return
    document.getElementById(section)?.scrollIntoView()
    useMoly.setState({ skillsSection: null })
  }, [section])
  const shared = isSharedSpace(scope)
  const switches = switchTargets(scope)
  const grok = scope.targets.find(
    (target) => target.vendor === 'grok' && !switches.includes(target)
  )
  const names = [
    ...new Set([
      ...skills.filter((skill) => !skill.error).map((skill) => skill.name),
      ...managedNames(scope.targets)
    ])
  ]
  return (
    <>
      <header className="skills-head">
        {shared ? (
          <p>{t('skills.shared')}</p>
        ) : (
          <>
            <p>
              {t(scope.scope.kind === 'base' ? 'skills.reachesBase' : 'skills.reaches', {
                place: scope.label
              })}
            </p>
            {scope.targets.map((target) => (
              <p key={target.id} className="num">
                <AgentLogo agent={target.vendor} /> {target.skillsDir}
              </p>
            ))}
          </>
        )}
      </header>
      {!shared && <SessionNote grok={scope.targets.some((target) => target.vendor === 'grok')} />}
      {error && !decision && <ErrorBanner message={error} />}
      {notice && (
        <p role="status" className="skills-note">
          {notice}
        </p>
      )}
      {shared && (
        <>
          <div className="skills-note">
            <Info aria-hidden="true" />
            <p>
              <strong>{t('skills.sharedIntro', { name: scope.label })}</strong>{' '}
              {t('skills.sharedBody')}
            </p>
          </div>
          <div className="flex gap-2 mb-4">
            <button type="button" className="btn btn-lg" onClick={openBase}>
              {t('skills.openBase')}
            </button>
            <button
              type="button"
              className="btn btn-lg"
              onClick={() => {
                if (scope.scope.kind === 'space')
                  openSettings('general', scope.scope.spaceId, null, null, 'push')
              }}
            >
              {t('skills.spaceSettings')}
            </button>
          </div>
        </>
      )}
      {!shared && presets.length > 0 && (
        <div className="preset-pills mb-4">
          <span className="text-xs text-muted">{t('presets.title')}</span>
          {presets.map((preset) => (
            <PresetPill
              key={preset.id}
              label={preset.name}
              count={presetCount(preset, scope)}
              total={presetTotal(preset, skills)}
              onClick={() => applyPreset(preset)}
            />
          ))}
        </div>
      )}
      {names.length > 0 && (
        <div className="skills-table-scroll">
          <table className="skills-table skills-scope-table">
            <thead>
              <tr>
                <th>{t('skills.fromLibrary')}</th>
                <th>{t('skills.state')}</th>
                <th>
                  <span className="skill-vendor">{t('skills.onHere')}</span>
                </th>
                {grok && (
                  <th>
                    <VendorLabel vendor="grok" />
                  </th>
                )}
                <th aria-label={t('skills.details')} />
              </tr>
            </thead>
            <tbody>
              {names.map((name) => {
                const skill = skills.find((skill) => skill.name === name)
                const unavailable = !skill || Boolean(skill.error)
                const states = switches.map((target) => target.states[name])
                const on = switches.some((target) => managed(target.states[name]))
                const only = onlyAgent(switches, name)
                const status = (['edited', 'outdated', 'current'] as const).find((s) =>
                  states.includes(s)
                )
                return (
                  <tr key={name}>
                    <td>
                      <b>{name}</b>
                      {!skill ? (
                        <p className="truncate">{t('skills.notInLibrary')}</p>
                      ) : skill.error ? (
                        <p role="alert" className="skill-error">
                          {skill.error}
                        </p>
                      ) : (
                        <p className="flex">
                          <span className="truncate min-w-0">{skill.description}</span>
                          {scope.targets.map(
                            (target) =>
                              target.links[name] && (
                                <span key={target.id} className="shrink-0 whitespace-pre">
                                  {skill.description && ' · '}
                                  {t('skills.linkedNote', {
                                    vendor: t(`vendor.${target.vendor}`),
                                    target: t(`vendor.${target.links[name]}`)
                                  })}
                                </span>
                              )
                          )}
                        </p>
                      )}
                    </td>
                    <td>
                      <div className="skill-states">
                        {status && (
                          <span className={`skill-state ${status}`}>{t(`skills.${status}`)}</span>
                        )}
                        {only && (
                          <span className="skill-state foreign">
                            {t('skills.onlyOn', { vendor: t(`vendor.${only}`) })}
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      <button
                        type="button"
                        className={`toggle ${states.includes('edited') ? 'skill-edited' : ''}`}
                        role="switch"
                        aria-label={t('skills.switchLabel', { name })}
                        aria-checked={on}
                        disabled={busy || !switches.length || (unavailable && !on)}
                        title={
                          !on && switches.some((target) => target.states[name] === 'foreign')
                            ? t('skills.foreign')
                            : t('skills.switchTitle', { place: scope.label })
                        }
                        onClick={() => {
                          if (!on && refuseTooBig(name)) return
                          void toggle(name, togglePlan(switches, name), scope.label, unavailable)
                        }}
                      />
                    </td>
                    {grok && (
                      <td>
                        <button
                          type="button"
                          className="toggle"
                          role="switch"
                          aria-label={t('skills.vendorSwitchLabel', {
                            name,
                            vendor: t('vendor.grok')
                          })}
                          aria-checked={managed(grok.states[name])}
                          disabled={busy || (unavailable && !managed(grok.states[name]))}
                          title={grok.states[name] === 'foreign' ? t('skills.foreign') : undefined}
                          onClick={() =>
                            void change(name, grok, scope.label, { removeOnly: unavailable })
                          }
                        />
                      </td>
                    )}
                    <td>
                      {!unavailable && (
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={t('skills.detailsFor', { name })}
                          onClick={() => openDetail(name)}
                        >
                          <ChevronRight />
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {offered.some(
        (target) => target.foreign.length || target.suites.length || target.legacy.length
      ) && (
        <section id={NEW_SKILLS_SECTION} className="skills-foreign">
          <div className="skills-foreign-heading">
            <h3>{t('skills.newSkillsSection')}</h3>
            {canAddAll && (
              <button
                type="button"
                className="btn skills-foreign-all"
                disabled={busy}
                onClick={() => setAdoptingAll(true)}
              >
                <Download aria-hidden="true" />
                {t('skills.adoptAll')}
              </button>
            )}
          </div>
          <div className="skills-table-scroll">
            <table className="skills-table">
              <tbody>
                {offered.flatMap((target) =>
                  target.foreign.map((skill) => {
                    const count = sameSkillCount(scopes, skill)
                    return (
                      <tr key={`${target.id}:${skill.path}`}>
                        <td title={skill.path}>
                          <b>{skill.name}</b>
                          <p
                            className={skill.key || skill.link ? 'truncate' : 'skill-error'}
                            role={!skill.key && !skill.link ? 'alert' : undefined}
                          >
                            {skill.description}
                            {count > 0 && (
                              <span className="skill-same">
                                {' '}
                                · {plural('skills.sameSkill', count)}
                              </span>
                            )}
                          </p>
                          {skill.link && <PathLine label={t('skills.linkTo')} path={skill.link} />}
                        </td>
                        <td>
                          <VendorLabel vendor={target.vendor} />
                        </td>
                        <td>
                          {!skill.link && (
                            <button
                              type="button"
                              className="btn"
                              disabled={busy || !skill.key}
                              title={
                                !skill.key
                                  ? t('skills.adoptBroken')
                                  : count > 0
                                    ? t('skills.sameSkillPlaces', { count: count + 1 })
                                    : undefined
                              }
                              onClick={() => void adopt(skill, target, scope.label)}
                            >
                              <Download aria-hidden="true" />
                              {t('skills.adopt')}
                            </button>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
                {scope.targets.flatMap((target) =>
                  target.suites.map((suite) => (
                    <ReadOnlyRow
                      key={`${target.id}:${suite.path}`}
                      name={suite.name}
                      line={plural('skills.suite', suite.count)}
                      vendor={target.vendor}
                      path={suite.path}
                      showPath
                    />
                  ))
                )}
                {scope.targets.flatMap((target) =>
                  target.legacy.map((skill) => (
                    <ReadOnlyRow
                      key={`${target.id}:${skill.path}`}
                      name={skill.name}
                      line={skill.description}
                      broken={!skill.key}
                      vendor={target.vendor}
                      path={skill.path}
                      showPath
                    />
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {scope.targets.some((target) => target.synced.length) && (
        <section className="skills-foreign">
          <div className="skills-foreign-heading">
            <h3>{t('skills.synced')}</h3>
            <p>{t('skills.syncedNote')}</p>
          </div>
          <div className="skills-table-scroll">
            <table className="skills-table">
              <tbody>
                {scope.targets.flatMap((target) =>
                  target.synced.map((skill) => (
                    <ReadOnlyRow
                      key={`${target.id}:${skill.name}`}
                      name={skill.name}
                      line={[skill.description, plural('skills.syncedCopies', skill.copies)]
                        .filter(Boolean)
                        .join(' · ')}
                      broken={!skill.key}
                      vendor={target.vendor}
                      path={skill.path}
                    />
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <PlacementDecision placement={placement} />
      {adoptingAll && (
        <AdoptAllDialog
          targets={offered}
          library={library}
          everywhere={everywhere}
          close={() => setAdoptingAll(false)}
          refresh={refresh}
        />
      )}
    </>
  )
}

function VendorLabel({ vendor }: { vendor: AgentKind }): React.JSX.Element {
  return (
    <span className="skill-vendor">
      <AgentLogo agent={vendor} />
      {t(`vendor.${vendor}`)}
    </span>
  )
}

function PathLine({ label, path }: { label?: string; path: string }): React.JSX.Element {
  return (
    <p className="truncate">
      {label && `${label} `}
      <span className="mono">{path}</span>
    </p>
  )
}

function ReadOnlyRow({
  name,
  line,
  broken = false,
  vendor,
  path,
  showPath = false
}: {
  name: string
  line: string
  broken?: boolean
  vendor: AgentKind
  path: string
  showPath?: boolean
}): React.JSX.Element {
  return (
    <tr>
      <td title={path}>
        <b>{name}</b>
        <p className={broken ? 'skill-error' : 'truncate'} role={broken ? 'alert' : undefined}>
          {line}
        </p>
        {showPath && <PathLine path={path} />}
      </td>
      <td>
        <VendorLabel vendor={vendor} />
      </td>
      <td />
    </tr>
  )
}
