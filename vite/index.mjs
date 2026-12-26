// Vite plugin: serves /config.json in `vite dev` from env/local.env, matching
// the file the CDK AppStack writes into the site bucket from env/prod.env
// (cdk/app-stack.ts). The env file is re-read on every request, so edits
// apply on reload.
//
//   import { localConfig } from "simplestack/vite";
//   export default defineConfig({ plugins: [react(), localConfig()] });
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

/**
 * The /config.json fields every app gets. CDK writes the same fields from
 * env/prod.env (siteConfig() in cdk/app-stack.ts): keep the two in sync.
 *
 * @param {Record<string, string | undefined>} env
 */
export function baseConfig(env) {
	const region = env.COGNITO_REGION || "us-east-1";
	return {
		apiBaseUrl: env.API_PREFIX || "/api",
		cognitoAuthority: `https://cognito-idp.${region}.amazonaws.com/${env.COGNITO_USER_POOL_ID ?? ""}`,
		cognitoClientId: env.COGNITO_CLIENT_ID ?? "",
		cognitoDomain: env.COGNITO_DOMAIN ?? "",
		googleEnabled: !!env.GOOGLE_CLIENT_ID,
	};
}

/** @param {import("./index.d.mts").LocalConfigOptions} [options] */
export function localConfig(options = {}) {
	const envFile = options.envFile ?? "../env/local.env";
	let file = envFile;
	return {
		name: "simplestack-local-config-json",
		apply: "serve",
		configResolved(config) {
			file = path.resolve(config.root, envFile);
		},
		configureServer(server) {
			server.middlewares.use("/config.json", (_req, res) => {
				let env;
				try {
					env = parseEnv(fs.readFileSync(file, "utf8"));
				} catch (err) {
					res.statusCode = 500;
					res.end(`config.json: cannot read ${file}: ${err.message}`);
					return;
				}
				res.setHeader("Content-Type", "application/json");
				res.setHeader("Cache-Control", "no-store");
				res.end(
					JSON.stringify({
						...baseConfig(env),
						...(options.extra ? options.extra(env) : {}),
					}),
				);
			});
		},
	};
}
