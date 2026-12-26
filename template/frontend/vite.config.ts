import { localConfig } from "simplestack/vite";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// In AWS the SPA and API share one CloudFront domain (/api/* -> Lambda), so
// the app always calls a relative "/api". Locally, Vite proxies /api to the
// Go server, which keeps the same-origin setup and avoids CORS.
// localConfig() serves /config.json from env/local.env (simplestack/vite).
export default defineConfig({
	plugins: [react(), localConfig()],
	server: {
		host: "0.0.0.0",
		proxy: {
			"/api": {
				target: process.env.API_PROXY_TARGET ?? "http://localhost:8080",
			},
		},
	},
	test: {
		environment: "jsdom",
	},
});
