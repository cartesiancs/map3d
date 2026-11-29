import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import dts from "vite-plugin-dts";

const page = (file: string) => fileURLToPath(new URL(file, import.meta.url));

// https://vitejs.dev/config/
export default defineConfig({
  // two pages: the app, and the embedded map other sites put in an iframe (src/embed, packages/map3d)
  build: { rollupOptions: { input: { main: page("./index.html"), embed: page("./embed.html") } } },
  plugins: [
    dts({
      insertTypesEntry: true,
      exclude: ["src/**/*.test.ts"],
    }),
    react({
      jsxImportSource: "@emotion/react",
      babel: {
        plugins: ["@emotion/babel-plugin"],
      },
    }),
  ],
  resolve: {
    alias: [{ find: "@", replacement: "/src" }],
  },
});
