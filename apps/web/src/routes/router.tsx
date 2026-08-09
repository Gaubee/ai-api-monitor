import { createRouter, createRootRoute, createRoute } from "@tanstack/react-router";
import { RootLayout } from "./__root.tsx";
import { WallPage } from "./wall.tsx";
import { ConfigPage } from "./config.tsx";
import { FormPage } from "./form.tsx";

// 路由树：/ → wall, /config → config, /form → form (可选 ?id= 编辑)
const rootRoute = createRootRoute({ component: RootLayout });

const wallRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: WallPage,
});

const configRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/config",
  component: ConfigPage,
});

const formRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/form",
  component: FormPage,
  validateSearch: (search: Record<string, unknown>) => ({
    id: (search.id as string | undefined) ?? undefined,
  }),
});

const routeTree = rootRoute.addChildren([wallRoute, configRoute, formRoute]);

export const router = createRouter({ routeTree });

// 注册类型（@tanstack/react-router 类型安全）
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
