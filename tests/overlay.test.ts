// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WorkspaceStatusOverlay, type ClientContextLike, type HostObservable } from '../src/client/overlay.ts'
import type { SessionListLike, SessionStatusSnapshotLike, WorkspaceSnapshotLike } from '../src/core/status.ts'

function observable<T>(initial: T): HostObservable<T> & { set(value: T): void; listeners: Set<() => void> } {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    listeners,
    getSnapshot: () => value,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    set(next) {
      value = next
      for (const listener of [...listeners]) listener()
    },
  }
}

function localeFixture(initial = 'zh') {
  let language = initial
  const dictionaries = new Map<string, Map<string, Record<string, string>>>()
  const listeners = new Set<() => void>()
  return {
    setLanguage(next: string) {
      language = next
      for (const listener of [...listeners]) listener()
    },
    register(namespace: string, locale: string, dict: Record<string, string>) {
      const byLocale = dictionaries.get(namespace) ?? new Map<string, Record<string, string>>()
      byLocale.set(locale, dict)
      dictionaries.set(namespace, byLocale)
      return () => { byLocale.delete(locale) }
    },
    bind(namespace: string) {
      return (key: string) => dictionaries.get(namespace)?.get(language)?.[key] ?? key
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
}

interface FixtureOptions {
  statuses?: [string, { running?: boolean; pendingInteraction?: unknown }][]
  workspaces?: WorkspaceSnapshotLike
  sessions?: SessionListLike
}

function createFixture(options: FixtureOptions = {}) {
  const statuses = observable<SessionStatusSnapshotLike>(new Map(options.statuses ?? []))
  const workspaces = observable<WorkspaceSnapshotLike>(options.workspaces ?? {
    items: [
      { workspaceId: 'w1', sessionIds: ['s1'] },
      { workspaceId: 'w2', sessionIds: ['s2'] },
      { workspaceId: 'w3', sessionIds: ['s3'] },
      { workspaceId: 'w4', sessionIds: ['s4'] },
    ],
  })
  const sessions = observable<SessionListLike>(options.sessions ?? { byId: {}, projectionsBySession: {} })
  const locale = localeFixture()
  const ctx: ClientContextLike = {
    sessions: { list: sessions },
    workspaces: { list: workspaces },
    uiSession: { sessionStatus: statuses },
    locale,
  }
  const overlay = new WorkspaceStatusOverlay(ctx, document)
  mounted.push(overlay)
  return { overlay, statuses, workspaces, sessions, locale }
}

function header(key: string, order: number, pad: string): string {
  return `<div class="wvg-group" data-wvg-group="${key}" role="treeitem" style="order:${order};padding-left:${pad}">`
    + '<span class="wvg-chevron" aria-hidden="true"></span>'
    + `<span class="wvg-label">${key === '默认' ? '默认' : key}</span>`
    + '<button class="wvg-more" type="button" aria-label="more"></button></div>'
}

function section(workspaceId: string, order: number, indent: string, title = workspaceId): string {
  return `<div class="workspace-section" style="order:${order};--dsh-workspace-indent:${indent}">`
    + `<div class="projectRow" data-row-key="workspace:${workspaceId}" role="treeitem">`
    + '<span class="slot folder"></span><span class="slot chevron"></span>'
    + `<span class="projectText"><span class="title">${title}</span></span>`
    + '<span class="rowActions"><button data-context-menu-trigger type="button"></button><button type="button"></button></span>'
    + '</div>'
    + `<div class="sessionRow" data-row-key="session:${workspaceId}-session"></div>`
    + '</div>'
}

function simpleTree(): void {
  document.body.innerHTML = '<div role="tree">'
    + header('默认', 0, '12px')
    + section('w1', 1, '20px')
    + '</div>'
}

const statusIcon = (target: ParentNode, kind: 'group' | 'workspace') =>
  target.querySelector<HTMLElement>(`[data-dsh-workspace-status="${kind}"]`)

const mounted: WorkspaceStatusOverlay[] = []

beforeEach(() => {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
})

afterEach(() => {
  for (const overlay of mounted.splice(0)) overlay.dispose()
})

describe('visual decoration', () => {
  it('adds icon-only status to the group header and workspace row without changing existing content', () => {
    simpleTree()
    const { overlay } = createFixture({ statuses: [['s1', { running: true }]], workspaces: { items: [{ workspaceId: 'w1', sessionIds: ['s1'] }] } })
    overlay.reconcile()
    const group = document.querySelector<HTMLElement>('.wvg-group')!
    const row = document.querySelector<HTMLElement>('.projectRow')!
    const gi = statusIcon(group, 'group')!
    const wi = statusIcon(row, 'workspace')!
    expect(gi).toBeTruthy()
    expect(wi).toBeTruthy()
    expect(gi.className).toBe('dws-spinner')
    expect(gi.dataset.dwsState).toBe('ongoing')
    expect(gi.getAttribute('role')).toBe('img')
    expect(gi.getAttribute('aria-label')).toBe('进行中')
    expect(gi.hasAttribute('title')).toBe(false)
    expect(gi.textContent).toBe('')
    expect(gi.previousElementSibling?.classList.contains('wvg-label')).toBe(true)
    expect(gi.nextElementSibling?.classList.contains('wvg-more')).toBe(true)
    expect(wi.nextElementSibling?.classList.contains('rowActions')).toBe(true)
    expect(group.querySelector('.wvg-label')?.textContent).toBe('默认')
    expect(row.querySelector('.title')?.textContent).toBe('w1')
    expect(document.querySelectorAll('[data-dsh-workspace-status]')).toHaveLength(2)
    expect(gi.children).toHaveLength(2)
    expect([...gi.children].every(child => child.getAttribute('aria-hidden') === 'true')).toBe(true)
    expect(gi.querySelectorAll('.dws-clip')).toHaveLength(2)
    const style = document.head.querySelector<HTMLStyleElement>('style[data-dsh-workspace-status-style]')!
    expect(style.textContent).toContain('pointer-events: none')
    expect(style.textContent).toContain('prefers-reduced-motion: reduce')
    overlay.dispose()
  })

  it('shows the native warning state for every blocking kind, outranking running', () => {
    simpleTree()
    const fixture = createFixture({ statuses: [['s1', { running: true, pendingInteraction: { kind: 'plan-review' } }]],
      workspaces: { items: [{ workspaceId: 'w1', sessionIds: ['s1'] }] } })
    const { overlay, statuses } = fixture
    const labels: [string, string][] = [
      ['approval', '等待批准'],
      ['plan-review', '等待计划审批'],
      ['question', '等待回答'],
      ['future-blocker', '等待你的操作'],
    ]
    for (const [kind, label] of labels) {
      statuses.set(new Map([['s1', { running: true, pendingInteraction: { kind } }]]))
      overlay.reconcile()
      const group = document.querySelector<HTMLElement>('.wvg-group')!
      const row = document.querySelector<HTMLElement>('.projectRow')!
      for (const icon of [statusIcon(group, 'group')!, statusIcon(row, 'workspace')!]) {
        expect(icon.className).toBe('dws-dot')
        expect(icon.dataset.dwsState).toBe('warning')
        expect(icon.getAttribute('aria-label')).toBe(label)
        expect(icon.children).toHaveLength(0)
      }
    }
    overlay.dispose()
  })

  it('keeps the same node across status changes and removes it when idle', () => {
    simpleTree()
    const { overlay, statuses } = createFixture({ statuses: [['s1', { running: true }]],
      workspaces: { items: [{ workspaceId: 'w1', sessionIds: ['s1'] }] } })
    overlay.reconcile()
    const row = document.querySelector<HTMLElement>('.projectRow')!
    const first = statusIcon(row, 'workspace')!
    statuses.set(new Map([['s1', { pendingInteraction: { kind: 'approval' } }]]))
    overlay.reconcile()
    expect(statusIcon(row, 'workspace')).toBe(first)
    expect(first.dataset.dwsState).toBe('warning')
    statuses.set(new Map([['s1', { running: false, completionUnread: true }]]))
    overlay.reconcile()
    expect(statusIcon(row, 'workspace')).toBeNull()
    expect(statusIcon(document.querySelector<HTMLElement>('.wvg-group')!, 'group')).toBeNull()
    overlay.dispose()
  })

  it('updates only the accessible label on locale change without replacing the icon', () => {
    simpleTree()
    const { overlay, locale } = createFixture({
      statuses: [['s1', { pendingInteraction: { kind: 'approval' } }]],
      workspaces: { items: [{ workspaceId: 'w1', sessionIds: ['s1'] }] },
    })
    overlay.reconcile()
    const row = document.querySelector<HTMLElement>('.projectRow')!
    const icon = statusIcon(row, 'workspace')!
    expect(icon.getAttribute('aria-label')).toBe('等待批准')
    locale.setLanguage('en')
    overlay.reconcile()
    expect(statusIcon(row, 'workspace')).toBe(icon)
    expect(icon.getAttribute('aria-label')).toBe('Waiting for approval')
    overlay.dispose()
  })
})

describe('virtual group topology and propagation', () => {
  function nestedTree(): void {
    // DOM order intentionally differs from the virtual order written by upstream.
    document.body.innerHTML = '<div role="tree">'
      + section('w4', 5, '20px')
      + section('w2', 3, '36px')
      + header('子分组', 2, '28px')
      + section('w1', 1, '20px')
      + header('另一组', 6, '12px')
      + header('默认', 0, '12px')
      + section('w3', 4, '36px')
      + section('w5', 7, '20px')
      + '</div>'
  }

  it('assigns workspaces by order and indent and propagates blocked over running through ancestors', () => {
    nestedTree()
    const workspaces: WorkspaceSnapshotLike = {
      items: [
        { workspaceId: 'w1', sessionIds: ['s1'] },
        { workspaceId: 'w2', sessionIds: ['s2'] },
        { workspaceId: 'w3', sessionIds: ['s3'] },
        { workspaceId: 'w4', sessionIds: ['s4'] },
        { workspaceId: 'w5', sessionIds: ['s5'] },
      ],
    }
    const { overlay } = createFixture({
      workspaces,
      statuses: [
        ['s1', { running: true }],
        ['s2', { pendingInteraction: { kind: 'plan-review' } }],
        ['s3', { running: true }],
        ['s4', { running: true }],
        ['s5', { running: true }],
      ],
    })
    overlay.reconcile()
    const groupIcon = (key: string) => statusIcon(document.querySelector<HTMLElement>(`[data-wvg-group="${key}"]`)!, 'group')
    expect(groupIcon('默认')?.dataset.dwsState).toBe('warning')
    expect(groupIcon('默认')?.getAttribute('aria-label')).toBe('等待计划审批')
    expect(groupIcon('子分组')?.dataset.dwsState).toBe('warning')
    expect(groupIcon('另一组')?.dataset.dwsState).toBe('ongoing')
    const rowIcon = (id: string) => statusIcon(document.querySelector<HTMLElement>(`[data-row-key="workspace:${id}"]`)!, 'workspace')
    expect(rowIcon('w1')?.dataset.dwsState).toBe('ongoing')
    expect(rowIcon('w2')?.dataset.dwsState).toBe('warning')
    expect(rowIcon('w3')?.dataset.dwsState).toBe('ongoing')
    expect(rowIcon('w4')?.dataset.dwsState).toBe('ongoing')
    expect(rowIcon('w5')?.dataset.dwsState).toBe('ongoing')
    overlay.dispose()
  })

  it('keeps collapsed (hidden) members in the aggregate and labels distinct blocked kinds', () => {
    document.body.innerHTML = '<div role="tree">'
      + header('默认', 0, '12px')
      + `<div style="order:1;--dsh-workspace-indent:20px;display:none">`
      + '<div class="projectRow" data-row-key="workspace:w1"><span class="projectText"><span class="title">w1</span></span><span class="rowActions"><button data-context-menu-trigger></button></span></div>'
      + '</div></div>'
    const { overlay } = createFixture({
      workspaces: { items: [{ workspaceId: 'w1', sessionIds: ['a', 'b'] }] },
      statuses: [
        ['a', { pendingInteraction: { kind: 'plan-review' } }],
        ['b', { pendingInteraction: { kind: 'approval' } }],
      ],
    })
    overlay.reconcile()
    const icon = statusIcon(document.querySelector<HTMLElement>('.wvg-group')!, 'group')!
    expect(icon.dataset.dwsState).toBe('warning')
    expect(icon.getAttribute('aria-label')).toBe('等待批准 · 等待计划审批')
    overlay.dispose()
  })

  it('shows a running spinner for subagent work and ignores archived sessions', () => {
    document.body.innerHTML = '<div role="tree">'
      + header('默认', 0, '12px') + section('w1', 1, '20px') + section('w2', 2, '20px')
      + '</div>'
    const { overlay } = createFixture({
      workspaces: { items: [
        { workspaceId: 'w1', sessionIds: ['s1'] },
        { workspaceId: 'w2', sessionIds: ['old'] },
      ], archivedSessionIds: ['old'] },
      statuses: [['s1', { running: false }], ['child', { running: true }], ['old', { running: true }]],
      sessions: {
        byId: { s1: { id: 's1', running: false } },
        projectionsBySession: { s1: { values: { subagentCatalog: [{ id: 'child' }] } } },
      },
    })
    overlay.reconcile()
    expect(statusIcon(document.querySelector<HTMLElement>('[data-row-key="workspace:w1"]')!, 'workspace')?.dataset.dwsState).toBe('ongoing')
    expect(statusIcon(document.querySelector<HTMLElement>('[data-row-key="workspace:w2"]')!, 'workspace')).toBeNull()
    const group = statusIcon(document.querySelector<HTMLElement>('.wvg-group')!, 'group')
    expect(group?.dataset.dwsState).toBe('ongoing')
    overlay.dispose()
  })
})

describe('failure handling, updates and lifecycle', () => {
  it('fails closed for malformed group topology but still decorates workspace rows', () => {
    document.body.innerHTML = '<div role="tree">'
      + header('默认', 0, '12px') + section('w1', 1, '41px')
      + '</div>'
    const { overlay } = createFixture({ statuses: [['s1', { running: true }]],
      workspaces: { items: [{ workspaceId: 'w1', sessionIds: ['s1'] }] } })
    overlay.reconcile()
    expect(statusIcon(document.querySelector<HTMLElement>('.wvg-group')!, 'group')).toBeNull()
    expect(statusIcon(document.querySelector<HTMLElement>('[data-row-key="workspace:w1"]')!, 'workspace')?.dataset.dwsState).toBe('ongoing')
    overlay.dispose()
  })

  it('cleans up when switching to official grouping and returns when virtual headers come back', () => {
    simpleTree()
    const tree = document.querySelector<HTMLElement>('[role="tree"]')!
    const saved = tree.innerHTML
    const { overlay } = createFixture({ statuses: [['s1', { running: true }]],
      workspaces: { items: [{ workspaceId: 'w1', sessionIds: ['s1'] }] } })
    overlay.reconcile()
    expect(document.querySelectorAll('[data-dsh-workspace-status]')).toHaveLength(2)
    tree.innerHTML = section('w1', 0, '0px')
    overlay.reconcile()
    expect(document.querySelectorAll('[data-dsh-workspace-status]')).toHaveLength(0)
    tree.innerHTML = saved
    overlay.reconcile()
    expect(document.querySelectorAll('[data-dsh-workspace-status]')).toHaveLength(2)
    overlay.dispose()
  })

  it('does not duplicate nodes or misplace them on repeated reconciliations', () => {
    simpleTree()
    const { overlay } = createFixture({ statuses: [['s1', { running: true }]],
      workspaces: { items: [{ workspaceId: 'w1', sessionIds: ['s1'] }] } })
    overlay.reconcile()
    const row = document.querySelector<HTMLElement>('.projectRow')!
    const first = statusIcon(row, 'workspace')
    for (let index = 0; index < 4; index += 1) overlay.reconcile()
    expect(statusIcon(row, 'workspace')).toBe(first)
    expect(row.querySelectorAll('[data-dsh-workspace-status]')).toHaveLength(1)
    expect(document.querySelectorAll('[data-dsh-workspace-status]')).toHaveLength(2)
    overlay.dispose()
  })

  it('reacts to virtual-group DOM mutations through the observer', async () => {
    simpleTree()
    const { overlay } = createFixture({ statuses: [['s1', { running: true }]],
      workspaces: { items: [{ workspaceId: 'w1', sessionIds: ['s1'] }] } })
    overlay.reconcile()
    const tree = document.querySelector<HTMLElement>('[role="tree"]')!
    tree.insertAdjacentHTML('beforeend', header('新分组', 2, '12px') + section('w2', 3, '20px'))
    await new Promise(resolve => setTimeout(resolve, 40))
    expect(statusIcon(document.querySelector<HTMLElement>('[data-wvg-group="新分组"]')!, 'group')).toBeNull()
    overlay.dispose()
  })

  it('removes every node, style and subscription on dispose', () => {
    simpleTree()
    const { overlay, statuses, locale } = createFixture({ statuses: [['s1', { running: true }]],
      workspaces: { items: [{ workspaceId: 'w1', sessionIds: ['s1'] }] } })
    overlay.reconcile()
    const statusSubscribers = statuses.listeners.size
    expect(statusSubscribers).toBeGreaterThan(0)
    overlay.dispose()
    expect(document.querySelectorAll('[data-dsh-workspace-status]')).toHaveLength(0)
    expect(document.head.querySelector('style[data-dsh-workspace-status-style]')).toBeNull()
    expect(statuses.listeners.size).toBe(0)
    expect(locale.bind('dsh-workspace-status')('status.running')).toBe('status.running')
    expect(() => overlay.dispose()).not.toThrow()
  })
})
