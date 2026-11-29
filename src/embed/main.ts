// embed.html: map3d inside another page's iframe (packages/map3d). The map loads only for the parents listed in
// clients.ts; any other page gets a notice, and neither the map code nor any map data is downloaded.

import { CLIENTS } from "./clients";
import { embedStart, viewFromParams } from "./view";

const params = new URLSearchParams(location.search);

/** the parent's origin, from its hello: the browser sets e.origin, so a page cannot claim another's */
function parentOrigin(): Promise<string | null> {
  if (window.parent === window) return Promise.resolve(null); // not in an iframe
  return new Promise((resolve) => {
    const onHello = (e: MessageEvent) => {
      if (e.source !== window.parent || e.data?.map3d !== 1 || e.data.type !== "hello") return;
      window.removeEventListener("message", onHello);
      resolve(e.origin);
    };
    window.addEventListener("message", onHello);
    setTimeout(() => resolve(null), 10_000);
  });
}

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

(async () => {
  const origin = await parentOrigin();
  const key = params.get("key");
  const hash = key ? await sha256(key) : null;
  if (!origin || !CLIENTS.some((c) => c.origin === origin && (!c.key || c.key === hash))) {
    document.body.textContent = "This page is not allowed to embed map3d.";
    if (origin) window.parent.postMessage({ map3d: 1, type: "unauthorized" }, origin);
    return;
  }
  embedStart.view = viewFromParams(params);
  (await import("./EmbedMap")).mount(origin, params);
})();
