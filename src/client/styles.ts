/** Scoped styles; colours, dimensions and motion mirror the native StateDot. */
export const STATUS_CSS = `
[data-dsh-workspace-status] {
  pointer-events: none;
  user-select: none;
  flex: none;
  box-sizing: border-box;
}

[data-dsh-workspace-status].dws-dot {
  position: relative;
  display: inline-block;
  width: 10px;
  height: 10px;
  color: var(--dsw-alias-state-warn-primary);
}

[data-dsh-workspace-status].dws-dot::after {
  content: '';
  position: absolute;
  inset: 20%;
  border-radius: 50%;
  background: currentColor;
}

[data-dsh-workspace-status].dws-spinner {
  position: relative;
  display: inline-block;
  width: 14px;
  height: 14px;
  color: var(--dsw-alias-label-tertiary);
  --dws-stroke: 1.1667px;
  --dws-inset: 0.875px;
}

[data-dsh-workspace-status] .dws-track,
[data-dsh-workspace-status] .dws-arc {
  position: absolute;
  box-sizing: border-box;
  border: var(--dws-stroke) solid currentColor;
  border-radius: 50%;
}

[data-dsh-workspace-status] .dws-track {
  inset: var(--dws-inset);
  opacity: 0.25;
}

[data-dsh-workspace-status] .dws-rotor {
  position: absolute;
  inset: 0;
  animation: dws-status-rotate 1.5s linear infinite;
  animation-delay: var(--dws-phase, 0ms);
  will-change: transform;
}

[data-dsh-workspace-status] .dws-clip {
  position: absolute;
  top: 0;
  width: 50%;
  height: 100%;
  overflow: hidden;
}

[data-dsh-workspace-status] .dws-clip[data-side='left'] { left: 0; }
[data-dsh-workspace-status] .dws-clip[data-side='right'] { right: 0; }

[data-dsh-workspace-status] .dws-arc {
  top: var(--dws-inset);
  width: calc(200% - 2 * var(--dws-inset));
  height: calc(100% - 2 * var(--dws-inset));
  forced-color-adjust: none;
  will-change: transform;
}

[data-dsh-workspace-status] .dws-clip[data-side='left'] .dws-arc {
  left: var(--dws-inset);
  border-color: currentColor transparent transparent currentColor;
  transform: rotate(81deg);
  animation: dws-status-breathe-left 1.5s ease-in-out infinite;
  animation-delay: var(--dws-phase, 0ms);
}

[data-dsh-workspace-status] .dws-clip[data-side='right'] .dws-arc {
  right: var(--dws-inset);
  border-color: currentColor currentColor transparent transparent;
  transform: rotate(-81deg);
  animation: dws-status-breathe-right 1.5s ease-in-out infinite;
  animation-delay: var(--dws-phase, 0ms);
}

@keyframes dws-status-rotate {
  to { transform: rotate(360deg); }
}

@keyframes dws-status-breathe-left {
  0%, 100% { transform: rotate(99deg); }
  50% { transform: rotate(62.5deg); }
}

@keyframes dws-status-breathe-right {
  0%, 100% { transform: rotate(-99deg); }
  50% { transform: rotate(-62.5deg); }
}

@media (forced-colors: active) {
  [data-dsh-workspace-status] .dws-clip[data-side='left'] .dws-arc {
    border-color: CanvasText transparent transparent CanvasText;
  }
  [data-dsh-workspace-status] .dws-clip[data-side='right'] .dws-arc {
    border-color: CanvasText CanvasText transparent transparent;
  }
}

@media (prefers-reduced-motion: reduce) {
  [data-dsh-workspace-status] .dws-rotor,
  [data-dsh-workspace-status] .dws-arc {
    animation: none;
    will-change: auto;
  }
}
`
