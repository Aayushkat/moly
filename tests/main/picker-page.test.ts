import { describe, expect, it } from 'vitest'
import { callSiteFrame } from '../../src/main/preview/picker/page/describe'

const JSX_FRAME =
  '    at exports.jsxDEV (http://h/node_modules/.vite/deps/react_jsx-dev-runtime.js?v=1:250:33)'

describe('picker-page', () => {
  it('finds the first frame outside React and dependencies', () => {
    expect(
      callSiteFrame(
        `Error: react-stack-top-frame\n${JSX_FRAME}\n    at Card (http://h/src/Card.tsx?t=1:12:7)`
      )
    ).toBe('    at Card (http://h/src/Card.tsx?t=1:12:7)')
    expect(
      callSiteFrame(
        'Error: react-stack-top-frame\n    at jsx (http://h/src/App.tsx:1:1)\n    at react-stack-bottom-frame (http://h/src/App.tsx:2:2)\n    at App (http://h/src/App.tsx:9:5)'
      )
    ).toBe('    at App (http://h/src/App.tsx:9:5)')
  })

  it('returns null when every frame is in dependencies', () => {
    expect(
      callSiteFrame(
        `Error: react-stack-top-frame\n${JSX_FRAME}\n    at x (http://h/node_modules/react/index.js:1:1)`
      )
    ).toBeNull()
  })
})
