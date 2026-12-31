import type { Plugin } from "vite";

export interface LocalConfigOptions {
	/** Relative to the Vite root. Default "../env/local.env". */
	envFile?: string;
	/**
	 * Extra /config.json fields. Pass the same to the AppStack's `site.config`.
	 */
	extra?: (
		env: Record<string, string | undefined>,
	) => Record<string, unknown>;
}

export function baseConfig(env: Record<string, string | undefined>): {
	apiBaseUrl: string;
	cognitoAuthority: string;
	cognitoClientId: string;
	cognitoDomain: string;
	googleEnabled: boolean;
};

export function localConfig(options?: LocalConfigOptions): Plugin;
