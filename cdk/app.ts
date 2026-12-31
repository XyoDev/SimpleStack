import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import { AppStack, type AppStackProps } from "./app-stack";
import { BaseStack, type BaseStackProps } from "./base-stack";
import { loadEnvFile, type EnvSettings } from "./env-file";
import { resolveVersion } from "./go-build";

export interface SimpleAppOptions {
	/** Holds env/, backend/ and frontend/. */
	rootDir: string;
	/** Beyond what env/<env>.env provides. */
	appProps?: (
		settings: EnvSettings,
	) => Partial<Omit<AppStackProps, "base" | "cognito" | "version">>;
	/** To use a subclass of BaseStack. */
	createBaseStack?: (
		scope: cdk.App,
		id: string,
		props: BaseStackProps,
		settings: EnvSettings,
	) => BaseStack;
	/** To use a subclass of AppStack. */
	createAppStack?: (
		scope: cdk.App,
		id: string,
		props: AppStackProps,
		settings: EnvSettings,
	) => AppStack;
	/** For tests, e.g. { bundlingStacks: [] }. */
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
 * Defines <APP_NAME>-Base and <APP_NAME>-App from env/prod.env. Context (-c
 * key=value): env (default "prod"), googleClientSecretName (default
 * "<app>/google-client-secret"), cognitoDomainPrefix (default
 * "<app>-<account>").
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

	const appUrl =
		settings.appUrl ??
		(settings.domainName && `https://${settings.domainName}/`);

	// Lambda@Edge functions must live in us-east-1.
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

	// The pool ID is baked into Lambda@Edge, so wait for the Base outputs.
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
