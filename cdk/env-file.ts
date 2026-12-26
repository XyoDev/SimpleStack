import * as fs from "node:fs";
import { parseEnv } from "node:util";

/**
 * Per-environment settings shared by CDK, the Go server and the Vite dev
 * server, read from a dotenv file (env/prod.env, env/local.env).
 */
export interface EnvSettings {
	/**
	 * APP_NAME: names the stacks (<APP_NAME>-Base, <APP_NAME>-App) and tags
	 * every resource. scripts/deploy.sh reads it too.
	 */
	appName?: string;
	cognitoRegion: string;
	userPoolId?: string;
	clientId?: string;
	cognitoDomain?: string;
	googleClientId?: string;
	appUrl?: string;
	/** Custom domain for the site, e.g. example.com (Route 53 zone must exist). */
	domainName?: string;
	/** Its Route 53 hosted zone ID; looked up from domainName when unset. */
	hostedZoneId?: string;
	/**
	 * AUTH_DOMAIN_NAME: custom sign-in domain in DOMAIN_NAME's zone, such as
	 * auth.example.com. Empty: sign-in stays on the amazoncognito.com prefix
	 * domain.
	 */
	authDomainName?: string;
	/** Any key in the file, for app-specific settings. Empty values are undefined. */
	get(key: string): string | undefined;
}

/** Reads a dotenv file. Empty values become undefined. */
export function loadEnvFile(file: string): EnvSettings {
	const raw = parseEnv(fs.readFileSync(file, "utf8")) as Record<
		string,
		string | undefined
	>;
	const get = (k: string) => raw[k]?.trim() || undefined;
	return {
		appName: get("APP_NAME"),
		cognitoRegion: get("COGNITO_REGION") ?? "us-east-1",
		userPoolId: get("COGNITO_USER_POOL_ID"),
		clientId: get("COGNITO_CLIENT_ID"),
		cognitoDomain: get("COGNITO_DOMAIN"),
		googleClientId: get("GOOGLE_CLIENT_ID"),
		appUrl: get("APP_URL"),
		domainName: get("DOMAIN_NAME")?.toLowerCase().replace(/\.$/, ""),
		hostedZoneId: get("HOSTED_ZONE_ID"),
		authDomainName: get("AUTH_DOMAIN_NAME")
			?.toLowerCase()
			.replace(/\.$/, ""),
		get,
	};
}
