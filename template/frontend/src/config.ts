/**
 * Runtime configuration, always fetched from /config.json so nothing is baked
 * in at build time:
 *   - AWS:      CDK writes it into the site bucket from env/prod.env
 *               (infra/lib/app-stack.ts)
 *   - vite dev: served from env/local.env (vite.config.ts)
 */
export type AppConfig = {
	apiBaseUrl: string;
	cognitoAuthority: string;
	cognitoClientId: string;
	cognitoDomain: string;
	googleEnabled: boolean;
};

let config: AppConfig | undefined;

export async function loadConfig(): Promise<AppConfig> {
	const res = await fetch("/config.json", { cache: "no-store" });
	if (!res.ok) throw new Error(`config.json: HTTP ${res.status}`);
	config = (await res.json()) as AppConfig;
	return config;
}

export function appConfig(): AppConfig {
	if (!config) throw new Error("appConfig() called before loadConfig()");
	return config;
}

/** OIDC redirect/logout URI: wherever the app is served from. */
export const appHost = () => `${window.location.origin}/`;
