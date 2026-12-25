/**
 * Pure status roll-up for workspace rows and virtual groups.
 *
 * There are only two visible states: blocked (the same warning dot as the
 * session row) and running (the spinner). Blocking outranks running; idle,
 * completed-unread and failed sessions contribute no workspace/group icon.
 */

export interface SessionStatusFact {
  readonly running?: boolean | undefined
  readonly pendingInteraction?: unknown
}

export type SessionStatusSnapshotLike = ReadonlyMap<string, SessionStatusFact>

export interface SessionSummaryLike {
  readonly id?: string
  readonly running?: boolean | undefined
}

export interface SessionProjectionLike {
  readonly values?: {
    readonly subagentCatalog?: readonly SessionSummaryLike[] | ReadonlyMap<string, SessionSummaryLike> | undefined
  } | undefined
}

export interface SessionListLike {
  readonly byId?: Readonly<Record<string, SessionSummaryLike | undefined>> | undefined
  readonly projectionsBySession?: Readonly<Record<string, SessionProjectionLike | undefined>> | undefined
}

export interface WorkspaceLike {
  readonly workspaceId: string
  readonly sessionIds?: readonly string[] | undefined
}

export interface WorkspaceSnapshotLike {
  readonly items?: readonly WorkspaceLike[] | undefined
  readonly archivedSessionIds?: readonly string[] | undefined
}

export interface VirtualGroupMembership {
  /** Virtual-group key as stored in `data-wvg-group`. */
  readonly key: string
  /** Enclosing virtual group, or undefined at the root. */
  readonly parent?: string | undefined
  /** Workspaces directly owned by this group, not its descendants. */
  readonly workspaceIds: readonly string[]
}

export type ScopeStatus =
  | { readonly state: 'pending'; readonly pendingKinds: readonly string[] }
  | { readonly state: 'running' }

const UNKNOWN_PENDING = 'unknown'

/**
 * Normalize the host's pending interaction. The public session-status table
 * stores a domain interaction object (`{ kind, ... }`); tolerate a bare kind
 * string as well. Any present interaction is blocking, including future kinds.
 */
export function pendingKindOf(interaction: unknown): string | undefined {
  if (interaction === undefined || interaction === null) return undefined
  if (typeof interaction === 'string') return interaction.trim() === '' ? UNKNOWN_PENDING : interaction
  if (typeof interaction === 'object') {
    const kind = (interaction as { readonly kind?: unknown }).kind
    return typeof kind === 'string' && kind.trim() !== '' ? kind : UNKNOWN_PENDING
  }
  return UNKNOWN_PENDING
}

function summaryById(list: SessionListLike | undefined, id: string): SessionSummaryLike | undefined {
  return list?.byId?.[id]
}

function catalogValues(
  catalog: SessionProjectionLike['values'] extends infer V
    ? V extends { readonly subagentCatalog?: infer C } ? C : never
    : never,
): readonly SessionSummaryLike[] {
  if (catalog === undefined || catalog === null) return []
  if (catalog instanceof Map) return [...catalog.values()]
  return Array.isArray(catalog) ? catalog : []
}

function runningOf(id: string, statuses: SessionStatusSnapshotLike, list: SessionListLike | undefined): boolean {
  const status = statuses.get(id)
  if (status?.running !== undefined) return status.running === true
  return summaryById(list, id)?.running === true
}

function hasRunningSubagent(id: string, statuses: SessionStatusSnapshotLike, list: SessionListLike | undefined): boolean {
  const catalog = list?.projectionsBySession?.[id]?.values?.subagentCatalog
  for (const child of catalogValues(catalog)) {
    if (typeof child.id !== 'string' || child.id === '') continue
    if (runningOf(child.id, statuses, list)) return true
  }
  return false
}

/**
 * Primary activity of one session, matching the native session row's order:
 * pending first, then main or subagent work. Completion reminders are ignored
 * because this overlay only communicates running and blocked states.
 */
export function sessionActivity(
  id: string,
  statuses: SessionStatusSnapshotLike,
  list?: SessionListLike,
): ScopeStatus | undefined {
  const status = statuses.get(id)
  const kind = pendingKindOf(status?.pendingInteraction)
  if (kind !== undefined) return { state: 'pending', pendingKinds: [kind] }
  if (runningOf(id, statuses, list) || hasRunningSubagent(id, statuses, list)) return { state: 'running' }
  return undefined
}

/** Merge two scoped summaries with blocked-over-running precedence. */
export function mergeScopeStatus(
  left: ScopeStatus | undefined,
  right: ScopeStatus | undefined,
): ScopeStatus | undefined {
  if (left === undefined) return right
  if (right === undefined) return left
  const pendingKinds: string[] = []
  const add = (kind: string): void => {
    if (!pendingKinds.includes(kind)) pendingKinds.push(kind)
  }
  if (left.state === 'pending') left.pendingKinds.forEach(add)
  if (right.state === 'pending') right.pendingKinds.forEach(add)
  if (pendingKinds.length > 0) return { state: 'pending', pendingKinds }
  return { state: 'running' }
}

/** Roll session facts up to each workspace using the workspace snapshot's ownership. */
export function deriveWorkspaceStatuses(
  snapshot: WorkspaceSnapshotLike | undefined,
  statuses: SessionStatusSnapshotLike,
  sessions?: SessionListLike,
): Map<string, ScopeStatus> {
  const result = new Map<string, ScopeStatus>()
  if (snapshot?.items === undefined) return result
  const archived = new Set(snapshot.archivedSessionIds ?? [])
  for (const workspace of snapshot.items) {
    let aggregate: ScopeStatus | undefined
    for (const sessionId of workspace.sessionIds ?? []) {
      if (archived.has(sessionId)) continue
      aggregate = mergeScopeStatus(aggregate, sessionActivity(sessionId, statuses, sessions))
    }
    if (aggregate !== undefined) result.set(workspace.workspaceId, aggregate)
  }
  return result
}

/**
 * Roll workspace states up the virtual-group tree. Every visible ancestor gets
 * the same blocked-over-running summary; cycles and unknown parents are ignored.
 */
export function deriveGroupStatuses(
  groups: readonly VirtualGroupMembership[],
  workspaceStatuses: ReadonlyMap<string, ScopeStatus>,
): Map<string, ScopeStatus> {
  const byKey = new Map(groups.map(group => [group.key, group] as const))
  const result = new Map<string, ScopeStatus>()
  for (const group of groups) {
    let cursor: VirtualGroupMembership | undefined = group
    const visited = new Set<string>()
    while (cursor !== undefined && !visited.has(cursor.key)) {
      visited.add(cursor.key)
      let aggregate = result.get(cursor.key)
      for (const workspaceId of group.workspaceIds) {
        aggregate = mergeScopeStatus(aggregate, workspaceStatuses.get(workspaceId))
      }
      if (aggregate !== undefined) result.set(cursor.key, aggregate)
      cursor = cursor.parent === undefined ? undefined : byKey.get(cursor.parent)
    }
  }
  return result
}
