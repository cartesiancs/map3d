# @cartesiancs/map3d

Puts the map3d 3D city map in a web page, a web app (PWA) or a Capacitor / Ionic app on iOS and Android. The
package has no dependencies. It adds an iframe of `https://map.fleet.im/embed.html` and controls it with
`postMessage`.

**The map only loads on pages that map3d lists.** Every other page gets a notice and the `unauthorized` event.
The list is `src/embed/clients.ts` in the map3d repository (see [Registering a site or app](#registering-a-site-or-app)).

## Use

```sh
npm install @cartesiancs/map3d
```

```ts
import { createMap3D } from "@cartesiancs/map3d";

const map = createMap3D(document.getElementById("map")!, {
  lat: 37.5665,
  lng: 126.978,
  distance: 1500, // camera distance in meters (default 1000)
  key: "…", // only if map3d gave you one (Capacitor apps)
  theme: "system", // "light" | "dark" | "system"
  roads: false, // draw roads
});

map.on("ready", () => {});
map.on("unauthorized", () => console.warn("this page is not registered with map3d"));
map.on("select", ({ building }) => console.log(building?.id, building?.tags.name)); // null: deselected
map.on("move", ({ lat, lng }) => {}); // the point the camera looks at

map.flyTo(35.1796, 129.0756, 2000); // at most once per second
map.setTheme("dark");
map.setRoads(true);
map.destroy(); // removes the iframe
```

The map fills its container, so give the container a size. You can call commands right away: they wait until the
map is ready.

React:

```tsx
function Map3DView() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const map = createMap3D(ref.current!, { lat: 37.5665, lng: 126.978 });
    return () => map.destroy();
  }, []);
  return <div ref={ref} style={{ width: "100%", height: 480 }} />;
}
```

The license credits (© OpenStreetMap contributors, ODbL) are part of the map and cannot be hidden.

## Capacitor / Ionic (iOS, Android)

Use the same code. All Capacitor apps share the same origins, so an app needs a key in addition to its origin:

| Platform | Origin |
|---|---|
| iOS | `capacitor://localhost` |
| Android | `https://localhost` (Capacitor 4 and later; `http://localhost` before) |

If you set a custom `server.hostname` or `androidScheme`, use the origin that results from it. If the map opens in
Safari instead of the iframe on iOS, add `map.fleet.im` to `server.allowNavigation` in `capacitor.config`.

## Registering a site or app

This is done in the map3d repository by its maintainer.

1. Websites and web apps: add the exact origin (`https://example.com`, with the port if it has one).
2. Apps: create a key, pass the key to `createMap3D({ key })`, and put its hash in the entry:

   ```sh
   KEY=$(openssl rand -hex 16); echo "$KEY"; printf %s "$KEY" | shasum -a 256
   ```

3. Add the entry to `src/embed/clients.ts`, then deploy the app:

   ```ts
   { name: "example.com", origin: "https://example.com" },
   { name: "My app (iOS)", origin: "capacitor://localhost", key: "<sha256 hex>" },
   { name: "My app (Android)", origin: "https://localhost", key: "<sha256 hex>" },
   ```

To revoke access, delete the entry. A website's origin cannot be faked, because the browser reports it. An app's
key ships inside the app, so it only deters copying, and deleting the entry revokes it.

## Local test

```sh
npm run dev                                       # map3d on :5173 (the only origin the CDN allows)
npx vite packages/map3d --port 5174 --strictPort  # this test host
```

Open `http://localhost:5174/example.html`. In development, `clients.ts` allows `http://localhost:5174`.

## Publish

```sh
cd packages/map3d && npm publish --access public
```

The package can be public: it does nothing on unregistered pages.
