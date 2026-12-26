import type { Plugin } from "vite";

export interface LocalConfigOptions {
	/** Dotenv file, relative to the Vite root. Default "../env/local.env". */
	envFile?: string;
	/**
	 * Extra /config.json fields from the env file, for app-specific settings.
	 * Pass the same fields to the AppStack's `site.config` for production.
	 */
	extra?: (
		env: Record<string, string | undefined>,
	) => Record<string, unknown>;
}

/** The /config.json fields every app gets. */
export function baseConfig(env: Record<string, string | undefined>): {
	apiBaseUrl: string;
	cognitoAuthority: string;
	cognitoClientId: string;
	cognitoDomain: string;
	googleEnabled: boolean;
};

/** Serves /config.json from the env file in `vite dev`. */
export function localConfig(options?: LocalConfigOptions): Plugin;
