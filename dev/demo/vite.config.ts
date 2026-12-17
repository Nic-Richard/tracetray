import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const { requestAllowed } = createRequire(import.meta.url)("./guard.cjs");
const from = (path: string) => fileURLToPath(new URL(path, import.meta.url));

function localOnly(): Plugin {
  return {
    name: "tracetray-demo-local-only",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!requestAllowed(req)) {
          res.statusCode = 403;
          return res.end("The TraceTray demo only answers on localhost.");
        }
        if (/^\/(sign-in|billing)([?#]|$)/.test(req.url || "")) {
          res.writeHead(302, { Location: "/app/" });
          return res.end();
        }
        next();
      });
    }
  };
}

export default defineConfig(({ command }) => {
  if (command !== "serve") throw new Error("The demo is a dev server and can't be built.");
  return {
    root: from("../../web"),
    base: "/app/",
    cacheDir: "/tmp/tracetray-demo-vite",
    plugins: [localOnly(), react()],
    resolve: { alias: { "@clerk/clerk-react": from("./clerk.tsx") } },
    server: {
      host: "0.0.0.0",
      port: 5173,
      strictPort: true,
      cors: false,
      proxy: { "^/(?!app(/|$)).*": { target: "http://server:5000", changeOrigin: false } }
    }
  };
});
