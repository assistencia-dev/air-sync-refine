import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { TicketNotificationListener } from "../components/TicketNotificationListener";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              if (/error loading dynamically imported module|failed to fetch dynamically imported module|importing a module script failed/i.test(String(error instanceof Error ? error.message : error))) {
                window.location.reload();
                return;
              }
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#123B82" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
      { name: "apple-mobile-web-app-title", content: "DBS AIR" },
      { title: "DBS Air | A Excelência Invisível que Move Grandes Operações" },
      {
        name: "description",
        content:
          "Projetamos e mantemos sistemas de climatização corporativa de alta performance. Silenciosos, eficientes e em perfeita conformidade técnica para os endereços mais exigentes do Rio de Janeiro.",
      },
      { name: "author", content: "DBS Air Refrigeração" },
      {
        property: "og:title",
        content: "DBS Air | A Excelência Invisível que Move Grandes Operações",
      },
      {
        property: "og:description",
        content:
          "Projetamos e mantemos sistemas de climatização corporativa de alta performance. Silenciosos, eficientes e em perfeita conformidade técnica para os endereços mais exigentes do Rio de Janeiro.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        name: "twitter:title",
        content: "DBS Air | A Excelência Invisível que Move Grandes Operações",
      },
      {
        name: "twitter:description",
        content:
          "Projetamos e mantemos sistemas de climatização corporativa de alta performance. Silenciosos, eficientes e em perfeita conformidade técnica para os endereços mais exigentes do Rio de Janeiro.",
      },
      {
        property: "og:image",
        content:
          "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/318f5c33-fbe2-471c-9c6f-690528769770/id-preview-1c4ad7aa--ad3dfd84-66c1-403e-9732-79cc4f2d70df.lovable.app-1784301888970.png",
      },
      {
        name: "twitter:image",
        content:
          "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/318f5c33-fbe2-471c-9c6f-690528769770/id-preview-1c4ad7aa--ad3dfd84-66c1-403e-9732-79cc4f2d70df.lovable.app-1784301888970.png",
      },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "stylesheet", href: "/dbs-design-system.css?v=20261123-brand-header-cleanup-1&rev=20261223-responsive-experience-1" },
      { rel: "icon", href: "/__l5e/assets-v1/4588320a-68f8-4932-9a72-8f318ecd3268/logo-dbs-air.jpg?v=20261029-logo-1", type: "image/jpeg" },
      { rel: "icon", href: "/favicon.ico?v=20261029-logo-1", type: "image/x-icon" },
      { rel: "manifest", href: "/manifest.webmanifest?v=20261029-logo-1" },
      { rel: "apple-touch-icon", href: "/__l5e/assets-v1/4588320a-68f8-4932-9a72-8f318ecd3268/logo-dbs-air.jpg?v=20261029-logo-1" },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap",
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <head>
        <script src="/module-recovery.js?v=20261113-pwa-recovery-2" data-preview={import.meta.env.DEV ? "true" : "false"} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  useEffect(() => {
    window.dispatchEvent(new Event("dbs:app-ready"));
  }, []);

  useEffect(() => {
    // Preview modules are served live by Vite and must never be controlled by a PWA worker.
    if (import.meta.env.DEV || typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    let disposed = false;
    let registration: ServiceWorkerRegistration | undefined;

    // A controller change means the new worker is active, not that the running
    // document must reload. Its already-loaded code can finish safely; a later
    // navigation/reload will request the current HTML and hashed assets. Forcing
    // a reload here can interrupt startup and create a blank-screen loop during
    // deployments when an old route chunk is still in flight.
    const onControllerChange = () => {
      if (disposed) return;
      console.info("DBS AIR: service worker updated; current screen kept open.");
    };
    const updateWorker = async () => {
      try {
        registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        if (disposed) return;
        // Explicitly ask the browser to check for a newer worker on app open/resume.
        await registration.update();
      } catch (error) {
        console.warn("DBS AIR: service worker update check unavailable", error);
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void updateWorker();
    };

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    if (document.readyState === "complete") void updateWorker();
    else window.addEventListener("load", updateWorker, { once: true });
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      disposed = true;
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      window.removeEventListener("load", updateWorker);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      <TicketNotificationListener />
    </QueryClientProvider>
  );
}
