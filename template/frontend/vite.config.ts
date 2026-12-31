import { localConfig } from "simplestack/vite";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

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
