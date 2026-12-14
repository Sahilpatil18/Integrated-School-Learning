import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./fonts.css";
import App from "./App";
import "./styles.css";

const savedTheme = localStorage.getItem("isl.theme");
if (savedTheme === "light" || savedTheme === "dark") document.documentElement.setAttribute("data-theme", savedTheme);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// Offline app shell. Production builds only; dev uses Vite's live server.
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register("/sw.js").then(async () => {
    await navigator.serviceWorker.ready;
    // Assets loaded before the worker took control are not in its cache yet; add them now
    // so the very first visit is already enough to open the app offline.
    const urls = performance
      .getEntriesByType("resource")
      .map((e) => e.name)
      .filter((u) => u.startsWith(location.origin) && !new URL(u).pathname.startsWith("/v1/"));
    const cache = await caches.open("classroom-shell-v1");
    // One by one: addAll is all-or-nothing, so a single missing file would cache nothing.
    await Promise.allSettled(["/", ...new Set(urls)].map((u) => cache.add(u)));
  });
}
