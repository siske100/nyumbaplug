import { QueryClientProvider } from "@tanstack/react-query";
import { MotionConfig } from "framer-motion";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import "./index.css";
import "./styles/dashboard.css";
import "./styles/auth.css";
import "./styles/story.css";
import "./styles/site.css";
import "./styles/about.css";
import "./styles/chat.css";
import { applyDevice } from "./lib/device";
import { ThemeProvider } from "./lib/theme";
import { queryClient, setUnauthorizedHandler } from "./lib/queryClient";

applyDevice();

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error: unknown) => {
    console.error("Service worker registration failed:", error);
  });
}

// Devtools are loaded only in development and never ship in the production bundle.
const Devtools = import.meta.env.DEV
  ? lazy(() => import("@tanstack/react-query-devtools").then((m) => ({ default: m.ReactQueryDevtools })))
  : () => null;

// A 401 from anywhere: drop every cached private result and return to sign-in.
setUnauthorizedHandler(() => {
  queryClient.clear();
  if (location.pathname !== "/sign-in") location.assign("/sign-in");
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MotionConfig reducedMotion="user">
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </MotionConfig>
      </ThemeProvider>
      <Suspense fallback={null}><Devtools /></Suspense>
    </QueryClientProvider>
  </StrictMode>,
);
