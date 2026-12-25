# @caorenmei/dsh-workspace-status

叠加在 [`@lkzc19/dsh-workspace-virtual-groups`](https://github.com/lkzc19/dsh-workspace-virtual-groups) 上的图标状态层：工作区里的会话运行时，工作区行和所属虚拟分组行显示转圈；会话进入阻塞（计划待审、审批/提权、等待回答等）时，显示与该会话行相同的黄色待处理状态点。

只有图标。不显示数字、悬停明细或设置，不提供按钮、菜单或新操作，也不替换官方侧栏。

## 行为

| 范围内会话 | 工作区行、分组行 |
| --- | --- |
| 任一有 `pendingInteraction` | 黄色待处理点（阻塞优先） |
| 无阻塞，任一在运行（含运行中的子代理） | 转圈 |
| 其余 | 无图标 |

- 祖先分组汇总所有后代分组和直属工作区；折叠不改变统计。图标出现在工作区行与分组行上，不新增会话行图标。
- 官方会话行的主状态优先级是「待处理 > 运行中」；本插件沿用同一优先级及 `StateDot` 的色值变量、尺寸、动画周期和减少动态效果行为。
- 已完成未读、失败和普通空闲不在本插件显示范围内；会话行自身的原生图标保持不变。
- 图标不接收鼠标或键盘输入。`role="img"` 的 `aria-label` 随中英文切换，供读屏使用，不是可见文案或悬停提示。
- 仅当虚拟分组层正在显示时装饰。切回官方分组方式会移除全部图标；切回虚拟分组后重新出现。分组 DOM 拓扑无法验证时只保留工作区图标，不猜测祖先关系。

状态事实只来自宿主公开的 `uiSession.sessionStatus`、`sessions` 与 `workspaces` 快照。插件不读取虚拟分组的写入接口，不修改上游包，也没有 Host 路由或持久化数据。

## 安装

通常由个人插件合集 `dsh-plugins` 一起安装；它替换原 `dsh-group-status` 行，并恢复被旧插件禁用的官方 `ui-workspace` 行。单独安装时：

```sh
dsh plugin --profile desktop add link:/absolute/path/to/dsh-workspace-status
```

本地源码安装前先构建（`lib/` 不入库）：

```sh
pnpm install
pnpm run build
```

还要启用 `@lkzc19/dsh-workspace-virtual-groups` 并选择「视图选项 → 分组方式 → 按虚拟分组」。安装、替换或更新客户端包后重启 DSH 使其重新装载插件。

## 开发

```sh
pnpm run typecheck
pnpm test
pnpm run build
```

`src/core/status.ts` 是无 DOM 的会话/工作区/分组聚合；`src/client/layout.ts` 适配虚拟分组 0.4.x 写出的行顺序与缩进；`src/client/overlay.ts` 负责订阅、DOM 装饰、样式和清理。若虚拟分组改变其渲染标记或缩进契约，应先用真实 DOM 更新 fixture 并补测试。

## 兼容性

目标 DSH `>=0.3.0-rc.5 <0.4.0-0`，虚拟分组 `@lkzc19/dsh-workspace-virtual-groups@0.4.x`。MIT。
