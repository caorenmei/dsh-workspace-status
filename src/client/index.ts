import { mountWorkspaceStatus, type ClientContextLike } from './overlay.ts'

/** Services waited for by the client fiber; facts come only from these public faces. */
export const inject = ['sessions', 'workspaces', 'uiSession', 'uiSession.sessionStatus', 'locale'] as const

interface ClientApplyContext extends ClientContextLike {
  effect(setup: () => () => void, label?: string): void
}

/** Register the icon overlay and tie its lifetime to the client plugin fiber. */
export function apply(ctx: ClientApplyContext): void {
  ctx.effect(() => mountWorkspaceStatus(ctx), 'dsh-workspace-status: workspace and group status icons')
}
