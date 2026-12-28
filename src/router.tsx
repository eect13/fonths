import { createHashHistory, createRouter } from "@tanstack/react-router";
import { AppErrorComponent } from "@/lib/error-component";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const history =
    typeof window !== "undefined" && import.meta.env.VITE_WEB_PREVIEW === "1"
      ? createHashHistory()
      : undefined;
  return createRouter({
    routeTree,
    ...(history ? { history } : {}),
    defaultErrorComponent: AppErrorComponent,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
