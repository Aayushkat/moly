import { describe, expect, it } from 'vitest'
import { mergeRemovals, pasteClean, stripHidden } from '../../src/shared/hidden-characters'

const ZWSP = '\u200B'
const ZWJ = '\u200D'
const ZWNJ = '\u200C'
const RLM = '\u200F'
const FE0F = '\uFE0F'
const MAN = '\u{1F468}'
const WOMAN = '\u{1F469}'
const GIRL = '\u{1F467}'

const stripped = (text: string, around?: { before: string; after: string }): string =>
  stripHidden(text, around).text

describe('removed kinds', () => {
  it('takes zero-width, direction and tag characters out of a paste and counts them', () => {
    expect(stripHidden(`a${ZWSP}b\u202Ec\u{E0041}`)).toEqual({
      text: 'abc',
      removed: { count: 3, kinds: ['tag', 'direction', 'zero-width'] }
    })
  })

  it('removes tag characters, one per code point', () => {
    expect(stripHidden('a\u{E0001}\u{E0041}\u{E007F}b')).toEqual({
      text: 'ab',
      removed: { count: 3, kinds: ['tag'] }
    })
  })

  it.each([
    '\u202A',
    '\u202B',
    '\u202C',
    '\u202D',
    '\u202E',
    '\u2066',
    '\u2067',
    '\u2068',
    '\u2069'
  ])('removes the bidi control %j', (character) => {
    expect(stripHidden(`a${character}b`).removed).toEqual({ count: 1, kinds: ['direction'] })
  })

  it.each([
    '\u200B',
    '\u2060',
    '\u2061',
    '\u2062',
    '\u2063',
    '\u2064',
    '\uFEFF',
    '\u180E',
    '\u00AD',
    '\u034F'
  ])('removes the zero-width character %j', (character) => {
    expect(stripHidden(`a${character}b`)).toEqual({
      text: 'ab',
      removed: { count: 1, kinds: ['zero-width'] }
    })
  })

  it.each(['\u0000', '\u0007', '\u001B', '\u007F', '\u0085', '\u009F'])(
    'removes the control character %j',
    (character) => {
      expect(stripHidden(`a${character}b`)).toEqual({
        text: 'ab',
        removed: { count: 1, kinds: ['control'] }
      })
    }
  )

  it.each(['\u115F', '\u1160', '\u3164', '\uFFA0', '\u206A', '\u206F', '\uFFF9', '\uFFFB'])(
    'removes the invisible character %j',
    (character) => {
      expect(stripHidden(`a${character}b`)).toEqual({
        text: 'ab',
        removed: { count: 1, kinds: ['other'] }
      })
    }
  )

  it('lists kinds in a fixed order whatever order they appear in', () => {
    const text = `\u0001\u3164${ZWSP}\u{E0041}\u202E\uFE0Fx`
    expect(stripHidden(text).removed).toEqual({
      count: 6,
      kinds: ['tag', 'direction', 'zero-width', 'variation-selector', 'control', 'other']
    })
  })

  it('returns a clean text unchanged with no removal', () => {
    const text = 'Plain text, accents \u00E9, \u65E5\u672C\u8A9E, tab\tand\nnewline'
    expect(stripHidden(text)).toEqual({ text, removed: null })
  })
})

describe('line breaks', () => {
  it('turns CRLF and a lone CR into LF without counting them', () => {
    expect(stripHidden('a\r\nb\rc\n')).toEqual({ text: 'a\nb\nc\n', removed: null })
  })
})

describe('joiners', () => {
  it('keeps ZWJ between emoji', () => {
    const family = `${MAN}${ZWJ}${WOMAN}${ZWJ}${GIRL}`
    expect(stripHidden(family)).toEqual({ text: family, removed: null })
  })

  it('keeps ZWJ after a variation selector or skin tone inside an emoji sequence', () => {
    const heartOnFire = `\u2764${FE0F}${ZWJ}\u{1F525}`
    const technologist = `${MAN}\u{1F3FD}${ZWJ}\u{1F4BB}`
    expect(stripHidden(heartOnFire).removed).toBeNull()
    expect(stripHidden(technologist).removed).toBeNull()
  })

  it('keeps ZWNJ in Persian and Arabic words', () => {
    const persian = '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645'
    expect(stripHidden(persian)).toEqual({ text: persian, removed: null })
  })

  it('keeps ZWJ and ZWNJ in Indic conjuncts', () => {
    const half = '\u0915\u094D\u200D\u0937'
    const full = '\u0915\u094D\u200C\u0937'
    expect(stripHidden(half).removed).toBeNull()
    expect(stripHidden(full).removed).toBeNull()
  })

  it('keeps ZWNJ after an Arabic diacritic', () => {
    expect(stripHidden('\u0628\u064E\u200C\u0647').removed).toBeNull()
    expect(stripHidden('\u0627\u0654\u200C\u0647').removed).toBeNull()
  })

  it('removes a joiner right after a kept Mongolian selector', () => {
    expect(stripHidden('\u1820\u180B\u200Dx')).toEqual({
      text: '\u1820\u180Bx',
      removed: { count: 1, kinds: ['zero-width'] }
    })
  })

  it('keeps ZWJ in Burmese conjuncts', () => {
    expect(stripHidden('\u1000\u103A\u200D\u101B').removed).toBeNull()
  })

  it('does not take an Arabic letter mark or digit as something to join', () => {
    expect(stripHidden('\u0628\u061C\u200Cx').text).toBe('\u0628\u061Cx')
    expect(stripHidden('\u0661\u200C').text).toBe('\u0661')
  })

  it('removes a joiner that joins nothing visible', () => {
    expect(stripHidden(`a${ZWJ}b${ZWNJ}c`)).toEqual({
      text: 'abc',
      removed: { count: 2, kinds: ['zero-width'] }
    })
    expect(stripHidden(`${ZWJ}${MAN}${ZWJ}`).text).toBe(MAN)
  })

  it('removes a joiner between emoji that is followed by something else', () => {
    expect(stripHidden(`${MAN}${ZWJ}a`).text).toBe(`${MAN}a`)
  })

  it('keeps only the first of a run of joiners', () => {
    const letter = '\u0628'
    expect(stripHidden(`${letter}${ZWNJ}${ZWNJ}${ZWNJ}`)).toEqual({
      text: `${letter}${ZWNJ}`,
      removed: { count: 2, kinds: ['zero-width'] }
    })
  })

  it('judges a joiner against the last character kept, so a removed one never bridges a run', () => {
    const letter = '\u0628'
    expect(stripHidden(`${letter}${ZWNJ}${ZWSP}${ZWNJ}`).text).toBe(`${letter}${ZWNJ}`)
    expect(stripHidden(`a${ZWSP}${ZWJ}${WOMAN}`).text).toBe(`a${WOMAN}`)
  })
})

describe('subdivision flags', () => {
  const england = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}'
  const scotland = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}'
  const wales = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}'

  it.each([england, scotland, wales])('keeps the flag %j', (flag) => {
    expect(stripHidden(`x${flag}y${flag}`)).toEqual({ text: `x${flag}y${flag}`, removed: null })
  })

  it('removes the tags of any other subdivision', () => {
    const texas = '\u{1F3F4}\u{E0075}\u{E0073}\u{E0074}\u{E0078}\u{E007F}'
    expect(stripHidden(texas)).toEqual({
      text: '\u{1F3F4}',
      removed: { count: 5, kinds: ['tag'] }
    })
  })

  it('removes tags hidden right after a real flag', () => {
    expect(stripHidden(`${england}\u{E0041}`)).toEqual({
      text: england,
      removed: { count: 1, kinds: ['tag'] }
    })
  })
})

describe('direction marks', () => {
  it('keeps them in right-to-left text', () => {
    const hebrew = `\u05E9\u05DC\u05D5\u05DD${RLM} abc`
    expect(stripHidden(hebrew)).toEqual({ text: hebrew, removed: null })
    const arabic = `\u0645\u0631\u062D\u0628\u0627\u061C!`
    expect(stripHidden(arabic).removed).toBeNull()
  })

  it('removes them from text with no right-to-left letters', () => {
    expect(stripHidden(`hello${RLM}\u200E world\u061C`)).toEqual({
      text: 'hello world',
      removed: { count: 3, kinds: ['direction'] }
    })
  })

  it('reads a right-to-left draft around the paste', () => {
    const around = { before: '\u05E9\u05DC\u05D5\u05DD ', after: '' }
    expect(stripped(`x${RLM}`, around)).toBe(`x${RLM}`)
    expect(stripped(`x${RLM}`, { before: 'hello ', after: '' })).toBe('x')
  })

  it('keeps a mark after another kept hidden character', () => {
    expect(stripHidden(`\u05E9 \u263A${FE0F}${RLM}`).removed).toBeNull()
    expect(stripHidden(`\u0628${ZWNJ}${RLM}`).removed).toBeNull()
  })

  it('keeps only the first mark of a run', () => {
    expect(stripHidden(`\u05E9${RLM}${RLM}${RLM}`).text).toBe(`\u05E9${RLM}`)
  })
})

describe('variation selectors', () => {
  it('keeps FE0E and FE0F after an emoji', () => {
    expect(stripHidden(`\u263A${FE0F}\u2764\uFE0E`).removed).toBeNull()
  })

  it('keeps FE0F in a keycap', () => {
    expect(stripHidden(`1${FE0F}\u20E3`).removed).toBeNull()
    expect(stripHidden(`1${FE0F}`).text).toBe('1')
  })

  it('keeps ideographic selectors after CJK', () => {
    expect(stripHidden('\u8FBB\u{E0100}\u845B\u{E0101}').removed).toBeNull()
    expect(stripHidden('\u{20000}\u{E0100}').removed).toBeNull()
    expect(stripHidden('\u5C0F\uFE00').removed).toBeNull()
  })

  it('keeps a Mongolian free variation selector after Mongolian', () => {
    expect(stripHidden('\u1820\u180B').removed).toBeNull()
  })

  it('removes a selector after a base that does not use it', () => {
    expect(stripHidden(`a${FE0F}b\u{E0100}c\u180B`)).toEqual({
      text: 'abc',
      removed: { count: 3, kinds: ['variation-selector'] }
    })
    expect(stripHidden('\u5C0F\uFE05').text).toBe('\u5C0F')
    expect(stripHidden(` ${FE0F}`).text).toBe(' ')
  })

  it('keeps one selector per base', () => {
    expect(stripHidden(`\u263A${FE0F}${FE0F}`).text).toBe(`\u263A${FE0F}`)
    expect(stripHidden('\u1820\u180B\u180B').text).toBe('\u1820\u180B')
    expect(stripHidden('\u8FBB\u{E0100}\u{E0101}').text).toBe('\u8FBB\u{E0100}')
  })

  it('judges a selector against the last character kept', () => {
    expect(stripHidden(`\u263A${ZWSP}${FE0F}`).text).toBe(`\u263A${FE0F}`)
    expect(stripHidden(`a${ZWSP}${FE0F}`).text).toBe('a')
  })

  it('removes a selector at the very start', () => {
    expect(stripHidden(`${FE0F}a`).text).toBe('a')
  })
})

describe('surrogate pairs at the edges', () => {
  it('reads an astral character before the paste whole', () => {
    expect(stripped(ZWJ + WOMAN, { before: MAN, after: '' })).toBe(ZWJ + WOMAN)
    expect(stripped('\u{E0100}', { before: '\u{20000}', after: '' })).toBe('\u{E0100}')
  })

  it('reads an astral character after the paste whole', () => {
    expect(stripped(MAN + ZWJ, { before: '', after: WOMAN })).toBe(MAN + ZWJ)
    expect(stripped(`a${ZWJ}`, { before: '', after: WOMAN })).toBe('a')
  })

  it('removes tag characters at both ends without splitting a pair', () => {
    expect(stripHidden(`\u{E0041}x\u{E0042}`)).toEqual({
      text: 'x',
      removed: { count: 2, kinds: ['tag'] }
    })
    expect(stripHidden(`${MAN}\u{E0041}`).text).toBe(MAN)
    expect(stripHidden(`\u{E0041}${MAN}`).text).toBe(MAN)
  })

  it('does not take the low half of an unrelated pair as the character before', () => {
    expect(stripped(ZWJ, { before: `${MAN}\uD83D`, after: '' })).toBe('')
  })
})

describe('mergeRemovals', () => {
  it('returns the other side when one is null, and null for two nulls', () => {
    const removed = { count: 2, kinds: ['tag' as const] }
    expect(mergeRemovals(null, removed)).toBe(removed)
    expect(mergeRemovals(removed, null)).toBe(removed)
    expect(mergeRemovals(null, null)).toBeNull()
  })

  it('adds counts and joins kinds in the fixed order', () => {
    expect(
      mergeRemovals(
        { count: 2, kinds: ['control', 'zero-width'] },
        { count: 1, kinds: ['tag', 'zero-width'] }
      )
    ).toEqual({ count: 3, kinds: ['tag', 'zero-width', 'control'] })
  })
})

describe('pasteClean', () => {
  it('puts the cleaned paste in the range and puts the caret after it', () => {
    expect(pasteClean('ab', { start: 1, end: 1 }, `x${ZWSP}y\u202E`)).toEqual({
      value: 'axyb',
      caret: 3,
      removed: { count: 2, kinds: ['direction', 'zero-width'] }
    })
  })

  it('replaces the selected text', () => {
    expect(pasteClean('hello world', { start: 0, end: 5 }, 'bye').value).toBe('bye world')
  })

  it('reads the characters either side of the range as context', () => {
    const persian = '\u0645\u06CC'
    expect(pasteClean(persian, { start: 2, end: 2 }, `${ZWNJ}\u062E`).removed).toBeNull()
    expect(pasteClean('a b', { start: 2, end: 2 }, `${ZWNJ}c`).value).toBe('a cb')
  })

  it('does not use the selected text as context', () => {
    const value = '\u0628 XYZ'
    expect(pasteClean(value, { start: 2, end: 5 }, ZWNJ).value).toBe('\u0628 ')
  })

  it('reads astral neighbours on both sides', () => {
    expect(pasteClean(`${MAN}${WOMAN}`, { start: 2, end: 2 }, ZWJ)).toEqual({
      value: `${MAN}${ZWJ}${WOMAN}`,
      caret: 3,
      removed: null
    })
  })

  it('returns the value unchanged with no removal for a clean paste', () => {
    expect(pasteClean('one two', { start: 3, end: 3 }, ' and')).toEqual({
      value: 'one and two',
      caret: 7,
      removed: null
    })
  })
})
