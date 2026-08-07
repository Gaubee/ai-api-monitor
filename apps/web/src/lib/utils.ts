import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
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
