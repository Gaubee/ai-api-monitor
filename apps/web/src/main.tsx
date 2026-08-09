import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { router } from "./routes/router.tsx";
import { initTheme } from "./styles/theme.ts";
import { connect } from "./lib/ws.ts";
import "./index.scss";

// 初始化主题 + WS 连接
initTheme();
connect();

const root = document.getElementById("root")!;
createRoot(root).render(<RouterProvider router={router} />);
