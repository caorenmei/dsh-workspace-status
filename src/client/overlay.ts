/** DOM overlay that decorates virtual group headers and official workspace rows. */
import {
  deriveGroupStatuses,
  deriveWorkspaceStatuses,
  type ScopeStatus,
  type SessionListLike,
  type SessionStatusSnapshotLike,
  type WorkspaceSnapshotLike,
} from '../core/status.ts'
import { scanVirtualGroupLayout, type VirtualGroupLayout } from './layout.ts'
import { installMessages, pendingLabel, type LocaleLike, type Messages } from './messages.ts'
import { STATUS_CSS } from './styles.ts'

export interface HostObservable<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

export interface ClientContextLike {
  readonly sessions?: { readonly list?: HostObservable<SessionListLike> | undefined } | undefined
  readonly workspaces?: { readonly list?: HostObservable<WorkspaceSnapshotLike> | undefined } | undefined
  readonly uiSession?: {
    readonly sessionStatus?: HostObservable<SessionStatusSnapshotLike> | undefined
  } | undefined
  readonly locale?: LocaleLike | undefined
}

interface Decoration {
  readonly element: HTMLElement
  readonly kind: 'group' | 'workspace'
}

const NO_STATUSES: SessionStatusSnapshotLike = new Map()

function isElement(node: Node): node is Element {
  return node.nodeType === 1
}

/** Build the same spinner layers used by the native StateDot (pure DOM, no React). */
function spinnerChildren(document: Document): HTMLElement[] {
  const span = (className: string): HTMLElement => {
    const node = document.createElement('span')
    node.className = className
    node.setAttribute('aria-hidden', 'true')
    return node
  }
  const rotor = span('dws-rotor')
  for (const side of ['left', 'right'] as const) {
    const clip = span('dws-clip')
    clip.dataset.side = side
    clip.append(span('dws-arc'))
    rotor.append(clip)
  }
  return [span('dws-track'), rotor]
}

export class WorkspaceStatusOverlay {
  private readonly document: Document
  private readonly window: (Window & typeof globalThis) | null
  private readonly messages: Messages
  private readonly style: HTMLStyleElement
  private readonly observer: MutationObserver
  private readonly disposers: (() => void)[] = []
  private readonly decorations = new Map<HTMLElement, Decoration>()
  private readonly statusSource: ClientContextLike['uiSession'] extends infer U
    ? U extends { readonly sessionStatus?: infer S } ? S : never
    : never
  private readonly workspaceSource: { readonly list?: HostObservable<WorkspaceSnapshotLike> | undefined } | undefined
  private readonly sessionSource: { readonly list?: HostObservable<SessionListLike> | undefined } | undefined
  private frame: number | undefined
  private usingTimeout = false
  private disposed = false

  constructor(private readonly ctx: ClientContextLike, document?: Document) {
    const hostDocument = document ?? globalThis.document
    this.document = hostDocument
    this.window = (hostDocument.defaultView as (Window & typeof globalThis) | null) ?? null
    this.statusSource = ctx.uiSession?.sessionStatus
    this.workspaceSource = ctx.workspaces
    this.sessionSource = ctx.sessions
    this.messages = installMessages(ctx.locale)

    this.style = hostDocument.createElement('style')
    this.style.dataset.dshWorkspaceStatusStyle = '1'
    this.style.textContent = STATUS_CSS
    hostDocument.head.append(this.style)

    const subscribe = <T>(source: HostObservable<T> | undefined): void => {
      if (source === undefined) return
      try {
        const dispose = source.subscribe(() => { this.schedule() })
        if (typeof dispose === 'function') this.disposers.push(dispose)
      } catch {
        // A detached source means no live facts; never let it break the sidebar.
      }
    }
    subscribe(this.statusSource)
    subscribe(this.workspaceSource?.list)
    subscribe(this.sessionSource?.list)
    if (ctx.locale !== undefined) {
      try {
        const dispose = ctx.locale.subscribe(() => { this.schedule() })
        if (typeof dispose === 'function') this.disposers.push(dispose)
      } catch { /* locale is only used for accessibility labels */ }
    }

    const Observer = this.window?.MutationObserver ?? globalThis.MutationObserver
    this.observer = new Observer((records) => {
      if (records.some(record => !this.isOwnMutation(record))) this.schedule()
    })
    const root = hostDocument.body ?? hostDocument.documentElement
    this.observer.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'data-wvg-group', 'data-row-key'],
    })
    this.schedule()
  }

  /** Merge all triggers into one animation frame. */
  private schedule(): void {
    if (this.disposed || this.frame !== undefined) return
    const run = (): void => {
      this.frame = undefined
      this.reconcile()
    }
    if (this.window !== null && typeof this.window.requestAnimationFrame === 'function') {
      this.usingTimeout = false
      this.frame = this.window.requestAnimationFrame(run)
      return
    }
    const timer = this.window?.setTimeout ?? globalThis.setTimeout
    this.usingTimeout = true
    this.frame = timer(run, 0) as unknown as number
  }

  /** Whether a mutation consists only of our own inserted/removed/updated nodes. */
  private isOwnMutation(record: MutationRecord): boolean {
    const target = record.target
    if (isElement(target) && target.closest('[data-dsh-workspace-status]') !== null) return true
    const changed = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)]
    if (changed.length === 0) return false
    return changed.every((node) => {
      if (isElement(node)) {
        return node.matches('[data-dsh-workspace-status]')
          || node.closest('[data-dsh-workspace-status]') !== null
      }
      return node.parentElement?.closest('[data-dsh-workspace-status]') !== null
    })
  }

  private snapshot<T>(source: HostObservable<T> | undefined): T | undefined {
    if (source === undefined) return undefined
    try { return source.getSnapshot() } catch { return undefined }
  }

  /** Recompute from live services and rendered virtual-group layout. */
  reconcile(): void {
    if (this.disposed) return
    const layout = scanVirtualGroupLayout(this.document)
    if (layout === null) {
      this.removeAll()
      return
    }

    const statuses = this.snapshot(this.statusSource) ?? NO_STATUSES
    const workspaceSnapshot = this.snapshot(this.workspaceSource?.list)
    const sessionList = this.snapshot(this.sessionSource?.list)
    const workspaceStatuses = deriveWorkspaceStatuses(workspaceSnapshot, statuses, sessionList)
    const groupStatuses = layout.groups === null
      ? null
      : deriveGroupStatuses(layout.groups, workspaceStatuses)

    const active = new Set<HTMLElement>()
    for (const [workspaceId, section] of layout.sections) {
      const row = this.workspaceRow(section, workspaceId)
      if (row === null) continue
      active.add(row)
      this.sync(row, 'workspace', workspaceStatuses.get(workspaceId), layout)
    }

    if (groupStatuses !== null) {
      for (const header of layout.headers) {
        active.add(header.element)
        this.sync(header.element, 'group', groupStatuses.get(header.key), layout)
      }
    }
    for (const [target, decoration] of this.decorations) {
      if (!active.has(target) || decoration.kind === 'group' && groupStatuses === null) {
        decoration.element.remove()
        this.decorations.delete(target)
      }
    }
  }

  private workspaceRow(section: HTMLElement, workspaceId: string): HTMLElement | null {
    const expected = `workspace:${workspaceId}`
    for (const row of Array.from(section.querySelectorAll<HTMLElement>('[data-row-key^="workspace:"]'))) {
      if (row.getAttribute('data-row-key') === expected) return row
    }
    return null
  }

  private sync(
    target: HTMLElement,
    kind: 'group' | 'workspace',
    status: ScopeStatus | undefined,
    layout: VirtualGroupLayout,
  ): void {
    const existing = this.decorations.get(target)
    if (status === undefined) {
      if (existing !== undefined) {
        existing.element.remove()
        this.decorations.delete(target)
      }
      return
    }

    let decoration = existing
    if (decoration === undefined) {
      const element = this.document.createElement('span')
      element.dataset.dshWorkspaceStatus = kind
      element.setAttribute('role', 'img')
      decoration = { element, kind }
      if (!this.insert(decoration.element, kind, target, layout)) return
      this.decorations.set(target, decoration)
    } else if (!decoration.element.isConnected) {
      if (!this.insert(decoration.element, kind, target, layout)) return
    } else if (!this.inPlace(decoration.element, kind, target)) {
      this.insert(decoration.element, kind, target, layout)
    }
    this.paint(decoration.element, status)
  }

  private insert(element: HTMLElement, kind: 'group' | 'workspace', target: HTMLElement, _layout: VirtualGroupLayout): boolean {
    if (kind === 'group') {
      const label = Array.from(target.children).find(child => child.classList.contains('wvg-label')) ?? null
      if (label === null) return false
      target.insertBefore(element, label.nextSibling)
      return true
    }
    const container = this.workspaceActionContainer(target)
    if (container !== null) target.insertBefore(element, container)
    else target.append(element)
    return true
  }

  private inPlace(element: HTMLElement, kind: 'group' | 'workspace', target: HTMLElement): boolean {
    if (element.parentElement !== target) return false
    if (kind === 'group') {
      const label = Array.from(target.children).find(child => child.classList.contains('wvg-label'))
      return label !== undefined && element.previousElementSibling === label
    }
    const container = this.workspaceActionContainer(target)
    return container === null ? element === target.lastElementChild : element.nextElementSibling === container
  }

  /** Find the official hover-action group without depending on hashed CSS class names. */
  private workspaceActionContainer(row: HTMLElement): HTMLElement | null {
    for (const child of Array.from(row.children)) {
      if (!(child instanceof HTMLElement) || child.hasAttribute('data-dsh-workspace-status')) continue
      if (child.querySelector('[data-context-menu-trigger]') !== null) return child
    }
    for (const child of Array.from(row.children)) {
      if (!(child instanceof HTMLElement) || child.hasAttribute('data-dsh-workspace-status')) continue
      if (child.querySelector('button') !== null) return child
    }
    return null
  }

  private paint(element: HTMLElement, status: ScopeStatus): void {
    const messages = this.messages
    const pending = status.state === 'pending'
    const signature = pending
      ? `warning:${status.pendingKinds.join(',')}`
      : 'ongoing'
    if (element.dataset.dwsSignature !== signature) {
      element.dataset.dwsSignature = signature
      element.dataset.dwsState = pending ? 'warning' : 'ongoing'
      element.className = pending ? 'dws-dot' : 'dws-spinner'
      if (pending) {
        element.replaceChildren()
        element.style.removeProperty('--dws-phase')
      } else {
        element.replaceChildren(...spinnerChildren(this.document))
        const now = this.window?.performance.now?.() ?? 0
        element.style.setProperty('--dws-phase', `${(-(now % 1500)).toFixed(2)}ms`)
      }
    }
    const label = pending
      ? pendingLabel(status.pendingKinds, key => messages.t(key))
      : messages.t('status.running')
    element.setAttribute('aria-label', label)
  }

  private removeAll(): void {
    for (const decoration of this.decorations.values()) decoration.element.remove()
    this.decorations.clear()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.frame !== undefined && this.window !== null) {
      if (this.usingTimeout) this.window.clearTimeout(this.frame)
      else if (typeof this.window.cancelAnimationFrame === 'function') this.window.cancelAnimationFrame(this.frame)
    }
    this.frame = undefined
    this.observer.disconnect()
    for (const dispose of this.disposers.splice(0)) {
      try { dispose() } catch { /* ignore */ }
    }
    this.removeAll()
    this.style.remove()
    this.messages.dispose()
  }
}

/** Mount the overlay and return an idempotent cleanup callback. */
export function mountWorkspaceStatus(ctx: ClientContextLike): () => void {
  const overlay = new WorkspaceStatusOverlay(ctx)
  return () => { overlay.dispose() }
}
