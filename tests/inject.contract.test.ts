// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { apply, inject } from '../src/client/index.ts'

let cleanup: (() => void) | undefined

afterEach(() => {
  cleanup?.()
  cleanup = undefined
  document.head.innerHTML = ''
  document.body.innerHTML = ''
})

describe('client service injection contract', () => {
  it('declares both the parent uiSession service and its nested sessionStatus service', () => {
    expect(inject).toEqual(expect.arrayContaining([
      'sessions',
      'workspaces',
      'uiSession',
      'uiSession.sessionStatus',
      'locale',
    ]))
  })

  it('mounts through the real apply entry using only declared top-level services', () => {
    const allowed = new Set<string>(inject)
    const base = {
      sessions: {
        list: {
          getSnapshot: () => ({ byId: {}, projectionsBySession: {} }),
          subscribe: () => () => {},
        },
      },
      workspaces: {
        list: {
          getSnapshot: () => ({ items: [] }),
          subscribe: () => () => {},
        },
      },
      uiSession: {
        sessionStatus: {
          getSnapshot: () => new Map(),
          subscribe: () => () => {},
        },
      },
      locale: {
        register: () => () => {},
        bind: () => (key: string) => key,
        subscribe: () => () => {},
      },
    }
    const strict = new Proxy(base, {
      get(target, property, receiver) {
        if (property === 'effect') {
          return (setup: () => () => void) => { cleanup = setup() }
        }
        if (typeof property === 'string' && !allowed.has(property)) {
          throw new Error(`cannot get property "${property}" without inject`)
        }
        return Reflect.get(target, property, receiver)
      },
    })
    expect(() => apply(strict as unknown as Parameters<typeof apply>[0])).not.toThrow()
    expect(cleanup).toBeTypeOf('function')
  })
})
