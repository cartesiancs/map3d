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

/** the map needs WebGL2; without it the host is told, so it can show something else */
function hasWebGL2() {
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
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
  if (!hasWebGL2()) {
    // nothing of the map is downloaded: the host shows its own fallback
    document.body.textContent = "This browser cannot show the 3D map (WebGL2 is unavailable).";
    window.parent.postMessage({ map3d: 1, type: "error", reason: "webgl" }, origin);
    return;
  }
  embedStart.view = viewFromParams(params);
  (await import("./EmbedMap")).mount(origin, params);
})();
