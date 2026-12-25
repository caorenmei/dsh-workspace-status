/**
 * Read the layout written by @lkzc19/dsh-workspace-virtual-groups 0.4.x.
 *
 * The virtual-group layer keeps official workspace rows and only reorders their
 * sections, inserting group headers. It exposes membership visually through the
 * inline \`order\` and indent values on those direct children. This module turns
 * that rendered contract into {group -> parent, direct workspaces} without
 * touching the upstream layer or its persistence route.
 */
import type { VirtualGroupMembership } from '../core/status.ts'

/** Current upstream layout constants: project rows indent 8px past their header. */
const WORKSPACE_HEADER_GAP = 8

export interface VirtualGroupHeader {
  readonly key: string
  readonly element: HTMLElement
}

export interface VirtualGroupLayout {
  readonly root: HTMLElement
  readonly headers: readonly VirtualGroupHeader[]
  /** workspaceId -> official section element containing its workspace row. */
  readonly sections: ReadonlyMap<string, HTMLElement>
  /** Validated hierarchy, or null when the rendered structure is not understood. */
  readonly groups: readonly VirtualGroupMembership[] | null
}

interface HeaderEntry {
  readonly type: 'header'
  readonly element: HTMLElement
  readonly key: string
  readonly order: number
}

interface SectionEntry {
  readonly type: 'section'
  readonly element: HTMLElement
  readonly workspaceId: string
  readonly order: number
}

type Entry = HeaderEntry | SectionEntry

function workspaceRowOf(section: HTMLElement): HTMLElement | null {
  return section.querySelector<HTMLElement>('[data-row-key^="workspace:"]')
}

function workspaceIdOf(section: HTMLElement): string | undefined {
  const key = workspaceRowOf(section)?.getAttribute('data-row-key') ?? ''
  if (!key.startsWith('workspace:')) return undefined
  const id = key.slice('workspace:'.length)
  return id === '' ? undefined : id
}

function finiteOrder(element: HTMLElement): number | undefined {
  const raw = element.style.order.trim()
  if (!/^\d+$/.test(raw)) return undefined
  const order = Number(raw)
  return Number.isSafeInteger(order) ? order : undefined
}

function px(value: string): number | undefined {
  if (!/^\d+(?:\.\d+)?px$/.test(value.trim())) return undefined
  const number = Number.parseFloat(value)
  return Number.isFinite(number) && number >= 0 ? number : undefined
}

/**
 * Locate the active virtual-group surface and parse its group topology.
 * Returns null when no virtual headers exist (the overlay has nothing to do).
 * If only group topology is malformed, \`groups\` is null but workspace rows
 * remain addressable through \`sections\`.
 */
export function scanVirtualGroupLayout(document: Document): VirtualGroupLayout | null {
  const firstHeader = document.querySelector<HTMLElement>('.wvg-group[data-wvg-group]')
  if (firstHeader === null) return null
  const root = firstHeader.closest<HTMLElement>('[role="tree"]') ?? firstHeader.parentElement
  if (root === null) return null

  const headers: VirtualGroupHeader[] = []
  const sections = new Map<string, HTMLElement>()
  const entries: Entry[] = []
  let topologyValid = true

  for (const child of Array.from(root.children)) {
    if (!(child instanceof HTMLElement)) continue
    if (child.classList.contains('wvg-group') && child.hasAttribute('data-wvg-group')) {
      const key = child.dataset.wvgGroup ?? ''
      const order = finiteOrder(child)
      if (key === '' || order === undefined || headers.some(header => header.key === key)) {
        topologyValid = false
        if (key !== '' && !headers.some(header => header.key === key)) {
          headers.push({ key, element: child })
        }
        continue
      }
      headers.push({ key, element: child })
      entries.push({ type: 'header', element: child, key, order })
      continue
    }
    const section = child
    const workspaceId = workspaceIdOf(section)
    if (workspaceId === undefined) continue
    const order = finiteOrder(section)
    if (sections.has(workspaceId)) topologyValid = false
    else sections.set(workspaceId, section)
    if (order === undefined) {
      topologyValid = false
      continue
    }
    entries.push({ type: 'section', element: section, workspaceId, order })
  }

  entries.sort((left, right) => left.order - right.order)
  for (let index = 1; index < entries.length; index += 1) {
    if (entries[index - 1]!.order === entries[index]!.order) topologyValid = false
  }
  if (headers.length === 0) topologyValid = false

  const groups: VirtualGroupMembership[] = []
  const groupByKey = new Map<string, { key: string; parent?: string; workspaceIds: string[] }>()
  const stack: { key: string; pad: number }[] = []
  const seenSections = new Set<string>()

  for (const entry of entries) {
    if (!topologyValid) break
    if (entry.type === 'header') {
      const pad = px(entry.element.style.paddingLeft)
      if (pad === undefined) {
        topologyValid = false
        break
      }
      while (stack.length > 0 && stack[stack.length - 1]!.pad >= pad) stack.pop()
      const parent = stack[stack.length - 1]?.key
      const group = parent === undefined ? { key: entry.key, workspaceIds: [] } : { key: entry.key, parent, workspaceIds: [] }
      if (groupByKey.has(entry.key)) {
        topologyValid = false
        break
      }
      groupByKey.set(entry.key, group)
      groups.push(group)
      stack.push({ key: entry.key, pad })
      continue
    }

    const indent = px(entry.element.style.getPropertyValue('--dsh-workspace-indent'))
    if (indent === undefined || seenSections.has(entry.workspaceId)) {
      topologyValid = false
      break
    }
    const targetPad = indent - WORKSPACE_HEADER_GAP
    while (stack.length > 0 && stack[stack.length - 1]!.pad > targetPad) stack.pop()
    const current = stack[stack.length - 1]
    if (current === undefined || Math.abs(current.pad - targetPad) > 0.001) {
      topologyValid = false
      break
    }
    const group = groupByKey.get(current.key)
    if (group === undefined) {
      topologyValid = false
      break
    }
    group.workspaceIds.push(entry.workspaceId)
    seenSections.add(entry.workspaceId)
  }

  return {
    root,
    headers,
    sections,
    groups: topologyValid ? groups : null,
  }
}
