// Who may embed map3d (embed.html, used by packages/map3d). Add an entry by hand and deploy; delete it to revoke.
//   origin  the page that holds the iframe, exact (scheme://host[:port]). The browser reports it: a site cannot fake it.
//   key     SHA-256 (hex) of the `key` the host passes. Needed where many apps share one origin: every Capacitor app
//           is capacitor://localhost on iOS and https://localhost on Android. The key itself ships inside the app,
//           so it only deters; delete the entry to revoke it. Make one:
//             KEY=$(openssl rand -hex 16); echo "$KEY"; printf %s "$KEY" | shasum -a 256
export type EmbedClient = { name: string; origin: string; key?: string };

export const CLIENTS: EmbedClient[] = [
  // { name: "example.com", origin: "https://example.com" },
  // { name: "My app (iOS)", origin: "capacitor://localhost", key: "<sha256 hex>" },
  // { name: "My app (Android)", origin: "https://localhost", key: "<sha256 hex>" },
  // the test page of packages/map3d (example.html), development only; on :5175 it needs ?key=test-key
  ...(import.meta.env.DEV
    ? [
        { name: "local test page", origin: "http://localhost:5174" },
        { name: "local test page (key)", origin: "http://localhost:5175", key: "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef" },
      ]
    : []),
];
