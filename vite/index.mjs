// Serves /config.json in `vite dev` from env/local.env, re-read on every
// request.
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

/**
 * Keep in sync with the fields CDK writes (cdk/app-stack.ts).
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
