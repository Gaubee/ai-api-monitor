import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/// 脱敏 API key：保留首 4 + 尾 4，中间省略。短 key 全掩码。
/// 如 "sk-abcdefgh12345678wxyz" → "sk-a…wxyz"
export function maskApiKey(key: string): string {
  if (!key) return "—";
  if (key.length <= 12) return "•".repeat(Math.min(key.length, 8));
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}

/// 从完整 URL 提取 host（去协议），用于紧凑展示。
/// 如 "https://api.openai.com/v1" → "api.openai.com/v1"
export function hostFromUrl(url: string): string {
  try {
    return new URL(url).host + new URL(url).pathname.replace(/\/$/, "");
  } catch {
    return url;
  }
}

/// shadcn-svelte utility: merges a type with an optional `el` ref so components
/// can forward a DOM element to the consumer.
export type WithElementRef<T, U extends HTMLElement = HTMLElement> = T & {
  el?: U;
};

/// shadcn-svelte utility: strips the `child` snippet from a type.
export type WithoutChild<T> = T extends { child?: unknown } ? Omit<T, "child"> : T;

/// shadcn-svelte utility: strips the `children` snippet from a type.
export type WithoutChildren<T> = T extends { children?: unknown } ? Omit<T, "children"> : T;

/// shadcn-svelte utility: strips both `child` and `children`.
export type WithoutChildrenOrChild<T> = WithoutChildren<WithoutChild<T>>;
