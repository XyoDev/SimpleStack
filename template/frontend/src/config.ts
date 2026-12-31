/**
 * From /config.json: written by CDK in AWS, served from env/local.env by Vite.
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

export const appHost = () => `${window.location.origin}/`;
