// URL search-param based router. Navigation = setting location.search (reload).

export type RouteName = "wall" | "detail" | "config" | "form";

export interface Route {
  name: RouteName;
  id?: string;
}

export function readRoute(): Route {
  if (typeof location === "undefined") return { name: "wall" };
  const params = new URLSearchParams(location.search);
  const r = params.get("r") ?? "wall";
  if (r === "config") return { name: "config" };
  if (r === "form") {
    const id = params.get("id");
    return { name: "form", id: id ?? undefined };
  }
  if (r === "detail") {
    const id = params.get("id");
    return id ? { name: "detail", id } : { name: "wall" };
  }
  return { name: "wall" };
}

export function go(name: RouteName, id?: string): void {
  const params = new URLSearchParams();
  params.set("r", name);
  if (id !== undefined) params.set("id", id);
  location.search = params.toString();
}

export function nav(name: RouteName, id?: string) {
  return () => go(name, id);
}
