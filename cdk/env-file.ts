import * as fs from "node:fs";
import { parseEnv } from "node:util";

export interface EnvSettings {
	/** Names the stacks and tags every resource. */
	appName?: string;
	cognitoRegion: string;
	userPoolId?: string;
	clientId?: string;
	cognitoDomain?: string;
	googleClientId?: string;
	appUrl?: string;
	/** Its Route 53 zone must exist. */
	domainName?: string;
	/** Looked up from domainName when unset. */
	hostedZoneId?: string;
	/** Empty keeps sign-in on the amazoncognito.com domain. */
	authDomainName?: string;
	/** For app-specific settings. Empty values are undefined. */
	get(key: string): string | undefined;
}

/** Empty values become undefined. */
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
