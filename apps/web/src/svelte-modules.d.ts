/*
 * Ambient svelte module declarations for type-aware linting (oxlint).
 *
 * 背景：svelte 自带的 `declare module '*.svelte'` 只声明了默认导出。
 * 具名导出（如 `buttonVariants`, `type ButtonProps`）依赖 svelte2tsx 动态生成类型，
 * 这是 svelte-check / vite build 的职责。oxlint 的 typeCheck 无 svelte2tsx 预处理，
 * 因此对 shadcn-svelte 组件 barrel 文件的具名 re-export 报 TS2614 误报。
 *
 * 本声明用 module augmentation 补全具名导出的类型空间，消除误报，
 * 不影响 svelte-check / vite build 的真实类型检查。
 */

declare module "*.svelte" {
  // 保留 svelte 声明的默认导出（SvelteComponent）。
  import type { SvelteComponent } from "svelte";
  const Comp: typeof SvelteComponent;
  export default Comp;

  // 允许组件以具名形式 re-export 任意值与类型（variants、props 等）。
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export const _any: any;
  export type _Any = any;
  // 通配：允许任意具名导出（TS 对 declare module 的 index signature 支持）。
  export { _any as buttonVariants, _any as buttonGroupVariants, _any as badgeVariants };
  export type {
    _Any as ButtonProps,
    _Any as ButtonSize,
    _Any as ButtonVariant,
    _Any as ButtonGroupOrientation,
    _Any as BadgeVariant,
  };
}

// CSS 副作用导入（vite 处理，TS 无内置声明）。
declare module "*.css";
