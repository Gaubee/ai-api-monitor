# Changelog

## v3.0.0 (2026-08-10)

### Breaking Changes

- **Web UI 完全重写：Svelte → React 19 + @carbon/react**
  - 技术栈：React 19 + TypeScript + @carbon/react 1.113 + @tanstack/react-router + sass-embedded
  - 移除全部 Svelte/Tailwind 依赖（svelte, bits-ui, @lucide/svelte, layerchart, tailwindcss 等）
  - 所有页面（Wall / Config / Form）用 Carbon Design System 组件重建

### Features

- **Agent logo 状态指示器**：卡片标题行用 Agent 产品 logo 替代默认 check/cross 图标
  - 22 个 Agent 的 SVG logo（crush/iflow 文字兜底）
  - hover tooltip 显示 Agent 名 + baseUrl
  - 深色/亮色主题自适应着色（卡片字体色）
  - `agentId` 字段贯穿 ProbeTarget 数据模型（含旧 target 反推补全）

- **Agent 凭证自动同步**：baseUrl/apiKey 跟随 agent 配置文件变更自动更新
  - 60 秒定时 reload + diff 检测
  - 变更事件记录为 ConfigChange（apiKey 脱敏）
  - 无 dirty flag，manual 编辑即时同步

- **配置变更事件 chart 标记**：chart 中用蓝色向下柱标记凭证变更时刻
  - tooltip 显示「配置变更 N 次」（按需）
  - Bucket 数据结构扩展 `configChanges` 字段

- **Samples 持久化（jsonl）**：探测历史 + 配置变更事件重启不丢失
  - `~/.ai-api-monitor/history/{targetId}.jsonl`，append-only
  - 文件权限 0600，ring buffer trim 到 MAX_SAMPLES

- **Chart 实时滑动**：时间轴随时间推进，老桶滚出窗口
  - 每卡片按桶宽度定时刷新，随机偏移错开刷新

- **Global Window 收纳到 Header**：时间窗口选择器从独立行收敛到 Header 的 inline Select

- **Probe Detail Modal 动态标题**：Modal 标题显示完整 providerName + model

### Fixes

- 主题 CSS 变量注入（g10/g100 `@include theme()`）——修复深色/亮色主题白底白卡问题
- HeaderGlobalBar Select flex 收敛——修复 Select 占满 Header 导致 Tag 挤压
- StatusBar tooltip 用 `--cds-background-inverse` / `--cds-text-inverse`——修复亮色白底白字
- StatusBar 用原生 div bars 替代 Carbon Charts——消除 toolbar 120px 溢出 + tooltip 完全可控
- Logo PNG 黑色背景去除（像素级 alpha 透明）
