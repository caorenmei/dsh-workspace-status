import { describe, expect, it } from 'vitest'
import {
  deriveGroupStatuses,
  deriveWorkspaceStatuses,
  mergeScopeStatus,
  pendingKindOf,
  sessionActivity,
  type SessionListLike,
  type SessionStatusSnapshotLike,
  type WorkspaceSnapshotLike,
} from '../src/core/status.ts'

function statuses(...entries: [string, { running?: boolean; pendingInteraction?: unknown; completionUnread?: boolean }][]): SessionStatusSnapshotLike {
  return new Map(entries)
}

describe('session primary activity', () => {
  it('treats every present pending interaction as blocking and outranking running', () => {
    for (const kind of ['approval', 'plan-review', 'question', 'future-blocker']) {
      expect(sessionActivity('s1', statuses(['s1', {
        running: true,
        pendingInteraction: { key: 'k', kind, sessionId: 's1' },
      }]))).toEqual({ state: 'pending', pendingKinds: [kind] })
    }
    expect(pendingKindOf({})).toBe('unknown')
    expect(pendingKindOf('approval')).toBe('approval')
    expect(pendingKindOf(undefined)).toBeUndefined()
  })

  it('uses running from the status table, falls back to the catalog, and ignores completion reminders', () => {
    expect(sessionActivity('s1', statuses(['s1', { running: true }]))).toEqual({ state: 'running' })
    expect(sessionActivity('s1', statuses(['s1', { running: false, completionUnread: true }]))).toBeUndefined()
    const list: SessionListLike = { byId: { s1: { id: 's1', running: true } } }
    expect(sessionActivity('s1', statuses(), list)).toEqual({ state: 'running' })
    expect(sessionActivity('s1', statuses(['s1', { running: false }]), list)).toBeUndefined()
  })

  it('counts a running subagent as its parent session running', () => {
    const list: SessionListLike = {
      byId: { s1: { id: 's1', running: false } },
      projectionsBySession: {
        s1: { values: { subagentCatalog: [{ id: 'child' }, { id: 'idle' }] } },
      },
    }
    const facts = statuses(['s1', { running: false }], ['child', { running: true }], ['idle', { running: false }])
    expect(sessionActivity('s1', facts, list)).toEqual({ state: 'running' })
    expect(sessionActivity('s1', statuses(['s1', { running: false }], ['child', { running: false }]), list)).toBeUndefined()
  })
})

describe('workspace roll-up', () => {
  it('merges sessions with blocked over running and skips archived sessions', () => {
    const snapshot: WorkspaceSnapshotLike = {
      items: [
        { workspaceId: 'w1', sessionIds: ['running', 'blocked'] },
        { workspaceId: 'w2', sessionIds: ['running'] },
        { workspaceId: 'w3', sessionIds: ['archived'] },
        { workspaceId: 'w4', sessionIds: ['idle'] },
      ],
      archivedSessionIds: ['archived'],
    }
    const facts = statuses(
      ['running', { running: true }],
      ['blocked', { running: true, pendingInteraction: { kind: 'approval' } }],
      ['archived', { running: true }],
      ['idle', { running: false }],
    )
    const result = deriveWorkspaceStatuses(snapshot, facts)
    expect([...result]).toEqual([
      ['w1', { state: 'pending', pendingKinds: ['approval'] }],
      ['w2', { state: 'running' }],
    ])
  })

  it('keeps all distinct blocking kinds for the accessible label', () => {
    const snapshot: WorkspaceSnapshotLike = { items: [{ workspaceId: 'w1', sessionIds: ['a', 'b', 'c'] }] }
    const facts = statuses(
      ['a', { pendingInteraction: { kind: 'plan-review' } }],
      ['b', { running: true }],
      ['c', { pendingInteraction: { kind: 'approval' } }],
    )
    expect(deriveWorkspaceStatuses(snapshot, facts).get('w1')).toEqual({
      state: 'pending',
      pendingKinds: ['plan-review', 'approval'],
    })
  })
})

describe('virtual group roll-up', () => {
  const groups = [
    { key: 'root', workspaceIds: ['w1'] },
    { key: 'child', parent: 'root', workspaceIds: ['w2'] },
    { key: 'leaf', parent: 'child', workspaceIds: ['w3'] },
    { key: 'other', workspaceIds: ['w4'] },
  ]

  it('penetrates state through every ancestor and lets blocked win across siblings', () => {
    const workspaces = new Map([
      ['w1', { state: 'running' as const }],
      ['w2', { state: 'pending' as const, pendingKinds: ['plan-review'] }],
      ['w3', { state: 'running' as const }],
      ['w4', { state: 'running' as const }],
    ])
    const result = deriveGroupStatuses(groups, workspaces)
    expect(result.get('leaf')).toEqual({ state: 'running' })
    expect(result.get('child')).toEqual({ state: 'pending', pendingKinds: ['plan-review'] })
    expect(result.get('root')).toEqual({ state: 'pending', pendingKinds: ['plan-review'] })
    expect(result.get('other')).toEqual({ state: 'running' })
  })

  it('omits idle groups and tolerates missing parents or cycles', () => {
    expect(deriveGroupStatuses([{ key: 'idle', workspaceIds: ['none'] }], new Map()).size).toBe(0)
    const cyclic = [
      { key: 'a', parent: 'b', workspaceIds: ['w'] },
      { key: 'b', parent: 'a', workspaceIds: [] },
    ]
    expect(deriveGroupStatuses(cyclic, new Map([['w', { state: 'running' }]])).get('b')).toEqual({ state: 'running' })
    expect(deriveGroupStatuses([{ key: 'orphan', parent: 'missing', workspaceIds: ['w'] }],
      new Map([['w', { state: 'running' }]]))).toEqual(new Map([['orphan', { state: 'running' }]]))
  })

  it('merges pending kinds without duplicates', () => {
    expect(mergeScopeStatus(
      { state: 'pending', pendingKinds: ['approval', 'question'] },
      { state: 'pending', pendingKinds: ['question', 'approval'] },
    )).toEqual({ state: 'pending', pendingKinds: ['approval', 'question'] })
    expect(mergeScopeStatus({ state: 'running' }, { state: 'running' })).toEqual({ state: 'running' })
  })
})
