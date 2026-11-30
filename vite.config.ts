import { defineConfig, type Plugin } from "vite";

/** Theme routes (see src/routes.ts). The dev and preview servers already fall back to
 *  index.html for /night etc.; for a static build each route gets a copy of the page at
 *  <route>/index.html so any static host serves it. The page reads the route from its URL. */
const ROUTES = ["night", "paper", "blueprint"];

function routePages(): Plugin {
  return {
    name: "route-pages",
    apply: "build",
    enforce: "post", // after Vite's own HTML plugin has emitted index.html
    generateBundle(_, bundle) {
      const index = bundle["index.html"];
      if (!index || index.type !== "asset") return;
      for (const r of ROUTES) this.emitFile({ type: "asset", fileName: `${r}/index.html`, source: index.source });
    },
  };
}

export default defineConfig({ plugins: [routePages()] });
