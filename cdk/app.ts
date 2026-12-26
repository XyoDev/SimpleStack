import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import { AppStack, type AppStackProps } from "./app-stack";
import { BaseStack, type BaseStackProps } from "./base-stack";
import { loadEnvFile, type EnvSettings } from "./env-file";
import { resolveVersion } from "./go-build";

export interface SimpleAppOptions {
	/** Repo root: holds env/, backend/ and frontend/. */
	rootDir: string;
	/** Settings for the App stack beyond what env/<env>.env provides. */
	appProps?: (
		settings: EnvSettings,
	) => Partial<Omit<AppStackProps, "base" | "cognito" | "version">>;
	/** Builds the Base stack; default `new BaseStack(...)`. Use for a subclass. */
	createBaseStack?: (
		scope: cdk.App,
		id: string,
		props: BaseStackProps,
		settings: EnvSettings,
	) => BaseStack;
	/** Builds the App stack; default `new AppStack(...)`. Use for a subclass. */
	createAppStack?: (
		scope: cdk.App,
		id: string,
		props: AppStackProps,
		settings: EnvSettings,
	) => AppStack;
	/** Passed to cdk.App, e.g. { bundlingStacks: [] } in tests. */
	appOptions?: cdk.AppProps;
}

export interface SimpleApp {
	app: cdk.App;
	settings: EnvSettings;
	base: BaseStack;
	/** Undefined until the Base outputs are in the env file. */
	appStack?: AppStack;
}

/**
 * The CDK app of a SimpleStack project: a Base stack (Cognito) and an App
 * stack (Go API, site, CloudFront), named <APP_NAME>-Base and <APP_NAME>-App.
 *
 * Settings come from env/prod.env (APP_NAME, Cognito IDs, Google client ID,
 * domain, sign-in domain, app URL), so a deploy needs no parameters: `npx cdk deploy --all`.
 *
 * Optional context (-c key=value):
 *   env                     env file to use, default "prod" (env/prod.env)
 *   googleClientSecretName  default "<app>/google-client-secret"
 *   cognitoDomainPrefix     default "<app>-<account>"
 *
 * Synth builds everything: the Go backend (go-build.ts) and the Vite frontend
 * (frontend-build.ts), with the local toolchains or in Docker if they're
 * missing. $VERSION, else the git short SHA, is stamped into the Go binary.
 */
export function createSimpleApp(options: SimpleAppOptions): SimpleApp {
	const app = new cdk.App(options.appOptions);
	const ctx = (k: string): string | undefined =>
		app.node.tryGetContext(k) || undefined;

	const envName = ctx("env") ?? "prod";
	const settings = loadEnvFile(
		path.join(options.rootDir, "env", `${envName}.env`),
	);
	const appName = settings.appName;
	if (!appName || !/^[A-Za-z][A-Za-z0-9-]*$/.test(appName)) {
		throw new Error(
			`env/${envName}.env: set APP_NAME (letters, digits and dashes, starting with a letter); got ${JSON.stringify(appName ?? "")}`,
		);
	}
	const slug = appName.toLowerCase();

	// With a custom domain the app URL is known up front: no need to deploy
	// once to learn the CloudFront name before Cognito can use it as a callback.
	const appUrl =
		settings.appUrl ??
		(settings.domainName && `https://${settings.domainName}/`);

	// Lambda@Edge functions must live in us-east-1, so the whole app does.
	const env = {
		account: process.env.CDK_DEFAULT_ACCOUNT,
		region: "us-east-1",
	};

	const { authDomainName, domainName } = settings;
	if (
		authDomainName &&
		!(domainName && authDomainName.endsWith(`.${domainName}`))
	) {
		throw new Error(
			`env/${envName}.env: AUTH_DOMAIN_NAME (${authDomainName}) must be a subdomain of DOMAIN_NAME (${domainName ?? "unset"})`,
		);
	}

	const baseProps: BaseStackProps = {
		env,
		googleClientId: settings.googleClientId,
		googleClientSecretName:
			ctx("googleClientSecretName") ?? `${slug}/google-client-secret`,
		cognitoDomainPrefix:
			ctx("cognitoDomainPrefix") ??
			`${slug}-${process.env.CDK_DEFAULT_ACCOUNT ?? "dev"}`,
		appUrl,
		authDomain:
			authDomainName && domainName
				? {
						name: authDomainName,
						zoneName: domainName,
						hostedZoneId: settings.hostedZoneId,
					}
				: undefined,
	};
	const baseId = `${appName}-Base`;
	const base = options.createBaseStack
		? options.createBaseStack(app, baseId, baseProps, settings)
		: new BaseStack(app, baseId, baseProps);

	// The App stack needs the concrete pool ID (baked into Lambda@Edge, which
	// has no env vars), so it waits until the Base outputs are in the env file.
	let appStack: AppStack | undefined;
	if (settings.userPoolId && settings.clientId) {
		const props: AppStackProps = {
			env,
			rootDir: options.rootDir,
			googleClientId: settings.googleClientId,
			domain: settings.domainName
				? {
						name: settings.domainName,
						hostedZoneId: settings.hostedZoneId,
					}
				: undefined,
			...options.appProps?.(settings),
			base,
			cognito: {
				userPoolId: settings.userPoolId,
				clientId: settings.clientId,
				domain: settings.cognitoDomain,
			},
			version: resolveVersion(options.rootDir),
		};
		const appId = `${appName}-App`;
		appStack = options.createAppStack
			? options.createAppStack(app, appId, props, settings)
			: new AppStack(app, appId, props);
	} else {
		console.warn(
			`${appName}-App skipped: set COGNITO_USER_POOL_ID and COGNITO_CLIENT_ID in env/${envName}.env (Base stack outputs)`,
		);
	}

	cdk.Tags.of(app).add("project", appName);
	return { app, settings, base, appStack };
}
