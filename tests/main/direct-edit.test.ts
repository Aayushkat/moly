import { parse } from '@babel/parser'
import { describe, expect, it } from 'vitest'
import { planDirectEdit } from '../../src/main/frontend/direct-edit'
import type { EditTarget, StyleEdit } from '../../src/shared/direct-edit'
import type { ProjectTheme, ThemeToken } from '../../src/shared/theme'

const token: ThemeToken = { category: 'spacing', name: '6', value: '1.5rem' }
const theme: ProjectTheme = { tailwind: 4, tokens: [token], unavailable: [], unresolved: [] }
const edit: StyleEdit = { property: 'paddingX', token }
const target: EditTarget = {
  file: 'src/Button.tsx',
  line: 1,
  tag: 'button',
  classes: ['px-4'],
  text: 'Choose',
  inlineStyle: [],
  shared: null,
  producerCount: 1
}
const source = 'export const Button = () => <button className="px-4">Choose</button>;\n'

function refusal(
  input: string,
  changes: Partial<EditTarget>,
  reason: string,
  message: string,
  before = 'px-4'
): void {
  expect(planDirectEdit(input, { ...target, ...changes }, edit, theme)).toEqual({
    ok: false,
    reason,
    message,
    instruction: `Set padding-x to px-6 (was ${before}) on <${changes.tag ?? 'button'} class=${JSON.stringify(changes.classes?.join(' ') ?? 'px-4')}> at src/Button.tsx:${changes.line ?? 1}; ${message.charAt(0).toLowerCase() + message.slice(1)}.`
  })
}

describe('direct-edit', () => {
  it('preserves all bytes outside the class', () => {
    expect(planDirectEdit(source, target, edit, theme)).toEqual({
      ok: true,
      after: source.replace('px-4', 'px-6'),
      summary: 'Changes 1 element made by this line',
      producerCount: 1
    })
  })
  it.each(['cn("px-4")', 'cond ? "px-4" : "px-2"', 'props.className'])(
    'refuses dynamic className %s',
    (expression) => {
      refusal(
        `<button className={${expression}}>Choose</button>`,
        {},
        'dynamic',
        'The element has dynamic attributes or content'
      )
    }
  )
  it('refuses a spread after the class', () => {
    refusal(
      '<button className="px-4" {...rest}>Choose</button>',
      {},
      'dynamic',
      'The element has dynamic attributes or content'
    )
  })
  it('refuses identical siblings', () => {
    refusal(
      '<><li className="x">One</li><li className="x">One</li></>',
      { tag: 'li', classes: ['x'], text: 'One' },
      'ambiguous',
      'More than one element in the source matches this one',
      'none'
    )
  })
  it('uses text to disambiguate siblings', () => {
    const input =
      '<><button className="px-4">Other</button><button className="px-4">Choose</button></>'
    expect(planDirectEdit(input, target, edit, theme)).toMatchObject({
      ok: true,
      after: input.replace('px-4">Choose', 'px-6">Choose')
    })
  })
  it('limits the line window', () => {
    refusal(source, { line: 17 }, 'notFound', 'Could not find the element in the source')
  })
  it('refuses shared and unknown components before parsing', () => {
    refusal(
      'invalid',
      { shared: { component: 'Card', places: 2 } },
      'shared',
      'Shared component Card, 2 places'
    )
    refusal(
      'invalid',
      { shared: 'unknown' },
      'sharedUnknown',
      'Could not tell whether button is shared'
    )
  })
  it('refuses tokens outside the theme, including forged values and wrong categories', () => {
    for (const invalid of [
      { ...token, name: '7' },
      { ...token, value: '999px' },
      { ...token, category: 'color' as const }
    ]) {
      expect(
        planDirectEdit(source, target, { property: 'paddingX', token: invalid }, theme)
      ).toEqual({
        ok: false,
        reason: 'notInTheme',
        message: 'The selected value is outside the project theme',
        instruction: `Set padding-x to px-${invalid.name} (was px-4) on <button class="px-4"> at src/Button.tsx:1; the selected value is outside the project theme.`
      })
    }
  })
  it('refuses inline overrides', () => {
    refusal(
      source,
      { inlineStyle: ['padding-left'] },
      'inlineOverride',
      'An inline style overrides this property'
    )
  })
  it.each([
    ['px-2 px-4', 'ambiguous', 'Cannot tell which class sets this property', 'px-2 px-4'],
    ['pl-2 px-4', 'conflict', 'A side-specific class conflicts with this edit', 'px-4']
  ] as const)('refuses %s with an exact instruction', (classes, reason, message, before) => {
    refusal(
      source.replace('px-4', classes),
      { classes: classes.split(' ') },
      reason,
      message,
      before
    )
  })
  it('escapes text as a JSON string and reparses it', () => {
    const result = planDirectEdit(
      '<p>Pick a plan</p>',
      { ...target, tag: 'p', classes: [] },
      { property: 'text', text: 'a < b {c} & d' },
      theme
    )
    expect(result).toMatchObject({ ok: true, after: '<p>{"a < b {c} & d"}</p>' })
    if (result.ok)
      expect(() => parse(result.after, { plugins: ['jsx', 'typescript'] })).not.toThrow()
  })
  it('edits a single string-literal expression child as text', () => {
    expect(
      planDirectEdit(
        '<p>{"A {b} <c> & \\"d\\""}</p>',
        { ...target, tag: 'p', classes: [] },
        { property: 'text', text: 'Second' },
        theme
      )
    ).toMatchObject({ ok: true, after: '<p>Second</p>' })
    expect(
      planDirectEdit(
        '<p>{"One"}</p>',
        { ...target, tag: 'p', classes: [] },
        { property: 'text', text: 'a {b}' },
        theme
      )
    ).toMatchObject({ ok: true, after: '<p>{"a {b}"}</p>' })
  })
  it('refuses expression children', () => {
    expect(
      planDirectEdit(
        '<p>{t("lead")}</p>',
        { ...target, tag: 'p', classes: [] },
        { property: 'text', text: 'New' },
        theme
      )
    ).toMatchObject({ ok: false, reason: 'dynamic' })
  })
  const variable: ThemeToken = { category: 'spacing', name: '--space-4', value: '1rem' }
  const cssTheme: ProjectTheme = { ...theme, tailwind: null, tokens: [variable] }
  it.each([
    ['<button style={{ padding: 8 }} />', "<button style={{ padding: 'var(--space-4)' }} />"],
    ['<button />', "<button style={{ padding: 'var(--space-4)' }} />"]
  ])('edits literal styles: %s', (input, after) => {
    expect(
      planDirectEdit(
        input,
        {
          ...target,
          classes: [],
          inlineStyle: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left']
        },
        { property: 'padding', token: variable },
        cssTheme
      )
    ).toMatchObject({ ok: true, after })
  })
  it.each(['{{ ...base }}', '{{ [k]: 1 }}', '{props.style}'])('refuses style %s', (style) => {
    expect(
      planDirectEdit(
        `<button style=${style} />`,
        { ...target, classes: [] },
        { property: 'padding', token: variable },
        cssTheme
      )
    ).toEqual({
      ok: false,
      reason: 'dynamic',
      message: 'The element has dynamic attributes or content',
      instruction:
        'Set padding to var(--space-4) (was none) on <button class=""> at src/Button.tsx:1; the element has dynamic attributes or content.'
    })
  })
  it('matches class sets independent of order and duplicates', () => {
    expect(
      planDirectEdit(
        source.replace('px-4', 'px-4 other'),
        { ...target, classes: ['other', 'px-4', 'other'] },
        edit,
        theme
      )
    ).toMatchObject({ ok: true, after: source.replace('px-4', 'px-6 other') })
  })
  it('preserves CRLF, quotes and surrounding formatting', () => {
    const input = 'const x = (\r\n  <button className=\'px-4\' title="ok">Choose</button>\r\n);'
    expect(planDirectEdit(input, target, edit, theme)).toMatchObject({
      ok: true,
      after: input.replace('px-4', 'px-6')
    })
  })
  it('inserts a class on an element without classes', () => {
    expect(
      planDirectEdit('<button disabled />', { ...target, classes: [] }, edit, theme)
    ).toMatchObject({ ok: true, after: '<button className="px-6" disabled />' })
  })
  it('refuses malformed source and duplicate class attributes', () => {
    refusal('<button', {}, 'notFound', 'Could not parse the source file')
    expect(
      planDirectEdit('<button className="px-4" className="px-4" />', target, edit, theme)
    ).toMatchObject({ ok: false, reason: 'dynamic' })
  })
  it('does not select a literal sibling when a dynamic sibling could match', () => {
    expect(
      planDirectEdit(
        '<><button className="px-4">Choose</button><button className={classes}>Choose</button></>',
        target,
        edit,
        theme
      )
    ).toMatchObject({ ok: false, reason: 'ambiguous' })
  })
  it('edits both axis style properties without reprinting the object', () => {
    const input = '<button style={{ paddingLeft: 2, color: "red", paddingRight: 3 }} />'
    expect(
      planDirectEdit(
        input,
        { ...target, classes: [] },
        { property: 'paddingX', token: variable },
        cssTheme
      )
    ).toMatchObject({
      ok: true,
      after: input
        .replace('paddingLeft: 2', "paddingLeft: 'var(--space-4)'")
        .replace('paddingRight: 3', "paddingRight: 'var(--space-4)'")
    })
  })
  it.each([
    ['{{ color: "red" }}', `{{ color: "red", padding: 'var(--space-4)' }}`],
    ['{{ color: "red", }}', `{{ color: "red", padding: 'var(--space-4)', }}`],
    ['{{}}', `{{ padding: 'var(--space-4)' }}`]
  ])('appends a style property to %s', (style, after) => {
    expect(
      planDirectEdit(
        `<button style=${style} />`,
        { ...target, classes: [] },
        { property: 'padding', token: variable },
        cssTheme
      )
    ).toMatchObject({ ok: true, after: `<button style=${after} />` })
  })
  it.each(['padding', 'padding-inline-start', 'all'])(
    'recognizes inline shorthand %s',
    (property) => {
      expect(
        planDirectEdit(source, { ...target, inlineStyle: [property] }, edit, theme)
      ).toMatchObject({ ok: false, reason: 'inlineOverride' })
    }
  )
  it('writes ordinary text directly', () => {
    expect(
      planDirectEdit(
        '<p>Old</p>',
        { ...target, tag: 'p', classes: [] },
        { property: 'text', text: 'New' },
        theme
      )
    ).toMatchObject({ ok: true, after: '<p>New</p>' })
  })
  it('reports only the edited family for dynamic classes', () => {
    refusal(
      '<button className={cn("px-4")}>Choose</button>',
      { classes: ['ml-auto', 'px-4', 'text-sm'] },
      'dynamic',
      'The element has dynamic attributes or content'
    )
  })
  it('filters dynamic siblings by visible text', () => {
    const input =
      '<><button className="px-4">Choose</button><button className={x}>Cancel</button></>'
    expect(planDirectEdit(input, target, edit, theme)).toMatchObject({
      ok: true,
      after: input.replace('px-4', 'px-6')
    })
  })
  it('retains a spread that may supply classes', () => {
    refusal(
      '<button {...props}>Choose</button>',
      {},
      'dynamic',
      'The element has dynamic attributes or content'
    )
  })
  it.each([
    ['New', '<p className="x">\n    New\n  </p>'],
    ['\nNew', '<p className="x">\n    {"\\nNew"}\n  </p>']
  ])('preserves text indentation for %j', (text, after) => {
    const result = planDirectEdit(
      '<p className="x">\n    Pick a plan&#32;\n  </p>',
      { ...target, tag: 'p', classes: ['x'] },
      { property: 'text', text },
      theme
    )
    expect(result).toMatchObject({ ok: true, after })
    if (result.ok)
      expect(() => parse(result.after, { plugins: ['jsx', 'typescript'] })).not.toThrow()
  })
  it('rejects non-variable tokens without Tailwind', () => {
    expect(planDirectEdit(source, target, edit, { ...theme, tailwind: null })).toMatchObject({
      ok: false,
      reason: 'notInTheme'
    })
  })
  it('reports repeated producers', () => {
    expect(planDirectEdit(source, { ...target, producerCount: 5 }, edit, theme)).toMatchObject({
      ok: true,
      summary: 'Changes 5 elements made by this line',
      producerCount: 5
    })
  })
})
