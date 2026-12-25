// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WorkspaceStatusOverlay, type ClientContextLike, type HostObservable } from '../src/client/overlay.ts'
import type { SessionStatusSnapshotLike, WorkspaceSnapshotLike } from '../src/core/status.ts'

const upstream = resolve('../dsh-plugins/node_modules/@lkzc19/dsh-workspace-virtual-groups/lib/client.js')

function observable<T>(initial: T): HostObservable<T> {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

function locale() {
  const dictionaries = new Map<string, Map<string, Record<string, string>>>()
  return {
    register(namespace: string, language: string, dict: Record<string, string>) {
      const byLanguage = dictionaries.get(namespace) ?? new Map<string, Record<string, string>>()
      byLanguage.set(language, dict)
      dictionaries.set(namespace, byLanguage)
      return () => { byLanguage.delete(language) }
    },
    bind(namespace: string) {
      return (key: string) => dictionaries.get(namespace)?.get('zh')?.[key] ?? key
    },
    subscribe() {
      return () => {}
    },
  }
}

function section(workspaceId: string): string {
  return `<div class="workspace-section"><div class="projectRow" data-row-key="workspace:${workspaceId}" role="treeitem">`
    + '<span class="folder"></span><span class="chevron"></span>'
    + `<span class="projectText"><span class="title">${workspaceId}</span></span>`
    + '<span class="rowActions"><button data-context-menu-trigger type="button"></button></span>'
    + '</div></div>'
}

describe.skipIf(!existsSync(upstream))('real virtual-groups client layout', () => {
  it('reads order and nesting written by the upstream DOM layer and decorates both levels', async () => {
    document.head.innerHTML = ''
    document.body.innerHTML = '<div role="tree">'
      + section('w1') + section('w2') + section('w3') + section('w4') + '</div>'
    Object.defineProperty(window, 'requestAnimationFrame', {
      configurable: true,
      value: (callback: FrameRequestCallback) => window.setTimeout(() => callback(Date.now()), 0),
    })
    Object.defineProperty(window, 'cancelAnimationFrame', {
      configurable: true,
      value: (handle: number) => window.clearTimeout(handle),
    })
    const manual = {
      categories: ['父组', '子组'],
      assignments: { w1: '父组', w2: '子组', w3: '子组' },
      parents: { 子组: '父组' },
      categoryOrder: ['父组', '子组'],
      mode: 'virtual',
    }
    const previousFetch = globalThis.fetch
    globalThis.fetch = (async () => ({
      ok: true,
      status: 200,
      async json() { return manual },
    })) as unknown as typeof fetch

    let module: { apply(ctx: unknown): void } | undefined
    Object.defineProperty(window, '__ModuleLoader__', {
      configurable: true,
      value: {
        load(input: { id: string; factory: (require: (id: string) => unknown) => unknown }) {
          module = input.factory(() => { throw new Error('unexpected runtime require') }) as { apply(ctx: unknown): void }
        },
      },
    })
    window.eval(readFileSync(upstream, 'utf8'))
    expect(module?.apply).toBeTypeOf('function')

    let disposeUpstream: (() => void) | undefined
    const uiLocale = locale()
    module!.apply({
      workspaces: { create: async () => ({ workspaceId: 'w1' }) },
      uiWorkspace: { pickDirectory: async () => null, startSession() {} },
      locale: uiLocale,
      effect(setup: () => () => void) { disposeUpstream = setup() },
    })

    let overlay: WorkspaceStatusOverlay | undefined
    try {
      for (let attempt = 0; attempt < 20 && document.querySelectorAll('.wvg-group').length < 2; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 15))
      }
      const headers = [...document.querySelectorAll<HTMLElement>('.wvg-group')]
      expect(headers.map(header => header.dataset.wvgGroup).sort()).toEqual(['默认', '父组', '子组'].sort())
      const parentHeader = headers.find(header => header.dataset.wvgGroup === '父组')!
      const childHeader = headers.find(header => header.dataset.wvgGroup === '子组')!
      expect(parentHeader.style.paddingLeft).not.toBe('')
      expect(Number.parseFloat(childHeader.style.paddingLeft))
        .toBeGreaterThan(Number.parseFloat(parentHeader.style.paddingLeft))

      const statuses: SessionStatusSnapshotLike = new Map([
        ['s1', { running: true }],
        ['s2', { running: true, pendingInteraction: { kind: 'plan-review' } }],
        ['s3', { running: true }],
      ])
      const workspaceSnapshot: WorkspaceSnapshotLike = {
        items: [
          { workspaceId: 'w1', sessionIds: ['s1'] },
          { workspaceId: 'w2', sessionIds: ['s2'] },
          { workspaceId: 'w3', sessionIds: ['s3'] },
          { workspaceId: 'w4', sessionIds: [] },
        ],
      }
      const ctx: ClientContextLike = {
        workspaces: { list: observable(workspaceSnapshot) },
        sessions: { list: observable({ byId: {}, projectionsBySession: {} }) },
        uiSession: { sessionStatus: observable(statuses) },
        locale: uiLocale,
      }
      overlay = new WorkspaceStatusOverlay(ctx, document)
      overlay.reconcile()
      const groupState = (key: string) => headers.find(header => header.dataset.wvgGroup === key)
        ?.querySelector<HTMLElement>('[data-dsh-workspace-status="group"]')
      const rowState = (id: string) => document.querySelector<HTMLElement>(`[data-row-key="workspace:${id}"]`)
        ?.querySelector<HTMLElement>('[data-dsh-workspace-status="workspace"]')
      expect(groupState('父组')?.dataset.dwsState).toBe('warning')
      expect(groupState('子组')?.dataset.dwsState).toBe('warning')
      expect(groupState('父组')?.previousElementSibling?.classList.contains('wvg-label')).toBe(true)
      expect(rowState('w1')?.dataset.dwsState).toBe('ongoing')
      expect(rowState('w2')?.dataset.dwsState).toBe('warning')
      expect(rowState('w3')?.dataset.dwsState).toBe('ongoing')
      expect(rowState('w4')).toBeNull()
    } finally {
      overlay?.dispose()
      disposeUpstream?.()
      globalThis.fetch = previousFetch
    }
  })
})
