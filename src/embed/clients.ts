// Who may embed map3d (embed.html, used by packages/map3d). Add an entry by hand and deploy; delete it to revoke.
//   origin  the page that holds the iframe, exact (scheme://host[:port]). The browser reports it: a site cannot fake it.
//   key     SHA-256 (hex) of the `key` the host passes. Needed where many apps share one origin: every Capacitor app
//           is capacitor://localhost on iOS and https://localhost on Android. The key itself ships inside the app,
//           so it only deters; delete the entry to revoke it. Make one:
//             KEY=$(openssl rand -hex 16); echo "$KEY"; printf %s "$KEY" | shasum -a 256
export type EmbedClient = { name: string; origin: string; key?: string };

export const CLIENTS: EmbedClient[] = [
  // Landlink (landlink.sh): the web app and its iOS / Android apps (Capacitor)
  { name: "Landlink (web)", origin: "https://landlink.sh" },
  { name: "Landlink (iOS)", origin: "capacitor://localhost", key: "2cc9638893b5dd0740378e2a74adfe269aef017b68a971c39a5b2824aa6e8a32" },
  { name: "Landlink (Android)", origin: "https://localhost", key: "2cc9638893b5dd0740378e2a74adfe269aef017b68a971c39a5b2824aa6e8a32" },
  // its local dev server (vite's default port), against this deployed map; any machine can be localhost, so the key
  { name: "Landlink (local dev)", origin: "http://localhost:5173", key: "2cc9638893b5dd0740378e2a74adfe269aef017b68a971c39a5b2824aa6e8a32" },
  // { name: "example.com", origin: "https://example.com" },
  // { name: "My app (iOS)", origin: "capacitor://localhost", key: "<sha256 hex>" },
  // { name: "My app (Android)", origin: "https://localhost", key: "<sha256 hex>" },
  // the test page of packages/map3d (example.html), development only; on :5175 it needs ?key=test-key
  ...(import.meta.env.DEV
    ? [
        { name: "local test page", origin: "http://localhost:5174" },
        { name: "Landlink (dev server)", origin: "http://localhost:5180" },
        { name: "local test page (key)", origin: "http://localhost:5175", key: "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef" },
      ]
    : []),
];
