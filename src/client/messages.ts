/** Visible output is icon-only; these strings are accessibility labels. */

export const LOCALE_NAMESPACE = 'dsh-workspace-status'

const zh = {
  'status.running': '进行中',
  'status.waitingApproval': '等待批准',
  'status.planReview': '等待计划审批',
  'status.waitingAnswer': '等待回答',
  'status.waiting': '等待你的操作',
} as const

export type MessageKey = keyof typeof zh

const en: Record<MessageKey, string> = {
  'status.running': 'Running',
  'status.waitingApproval': 'Waiting for approval',
  'status.planReview': 'Waiting for plan review',
  'status.waitingAnswer': 'Waiting for an answer',
  'status.waiting': 'Waiting for you',
}

export interface LocaleLike {
  register(namespace: string, locale: string, dict: Record<string, string>): () => void
  bind(namespace: string): (key: string) => string
  subscribe(listener: () => void): () => void
}

export interface Messages {
  readonly t: (key: MessageKey) => string
  readonly dispose: () => void
}

/**
 * Register zh/en dictionaries with the host locale service. The translator reads
 * the current host language on each call, so the next reconciliation relabels
 * existing icons after a language switch.
 */
export function installMessages(locale: LocaleLike | undefined): Messages {
  const disposers: (() => void)[] = []
  let translate: ((key: string) => string) | undefined
  if (locale !== undefined) {
    try {
      disposers.push(locale.register(LOCALE_NAMESPACE, 'zh', { ...zh }))
      disposers.push(locale.register(LOCALE_NAMESPACE, 'en', { ...en }))
      translate = locale.bind(LOCALE_NAMESPACE)
    } catch {
      // Missing locale plumbing must not hide status icons.
      for (const dispose of disposers) {
        try { dispose() } catch { /* ignore */ }
      }
      disposers.length = 0
      translate = undefined
    }
  }
  return {
    t: (key) => {
      let value: string | undefined
      try { value = translate?.(key) } catch { value = undefined }
      if (value === undefined || value === '' || value === key) return zh[key] ?? en[key]
      return value
    },
    dispose: () => {
      for (const dispose of disposers) {
        try { dispose() } catch { /* ignore */ }
      }
      disposers.length = 0
      translate = undefined
    },
  }
}

const KNOWN_ORDER = ['approval', 'plan-review', 'question'] as const
const KNOWN_KEYS: Record<(typeof KNOWN_ORDER)[number], MessageKey> = {
  approval: 'status.waitingApproval',
  'plan-review': 'status.planReview',
  question: 'status.waitingAnswer',
}

/** Build an accessible label from the distinct blocking kinds in one scope. */
export function pendingLabel(kinds: readonly string[], t: (key: MessageKey) => string): string {
  const labels: string[] = []
  const add = (label: string): void => {
    if (!labels.includes(label)) labels.push(label)
  }
  for (const kind of KNOWN_ORDER) {
    if (kinds.includes(kind)) add(t(KNOWN_KEYS[kind]))
  }
  if (kinds.some(kind => !(KNOWN_ORDER as readonly string[]).includes(kind))) add(t('status.waiting'))
  return labels.length === 0 ? t('status.waiting') : labels.join(' · ')
}
