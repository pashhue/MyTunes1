import { createRoot } from "react-dom/client";
import { App } from "@mytunes/shared";

createRoot(document.getElementById("root")!).render(<App />);

if ("serviceWorker" in navigator && location.protocol !== "file:") window.addEventListener("load", async () => {
  await navigator.serviceWorker.register("./sw.js");
  // при первом визите файлы загружены до запуска service worker — кладём их в кэш сами
  const loaded = performance.getEntriesByType("resource").map((e) => e.name).filter((u) => u.startsWith(location.origin));
  await (await caches.open("mytunes-v1")).addAll([...new Set([location.href, ...loaded])]);
});
