// Synthesizes the stacks without AWS access or real builds (bundlingStacks:
// [] skips the Go and Vite bundling). Run: npm test.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import * as cdk from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import { AppStack, createSimpleApp, type AppStackProps } from "./index";

const IDS = {
	COGNITO_USER_POOL_ID: "us-east-1_TEST",
	COGNITO_CLIENT_ID: "client123",
	COGNITO_DOMAIN: "https://test.auth.us-east-1.amazoncognito.com",
};

/** A fake repo: env/prod.env plus empty backend/ and frontend/ dirs. */
function fakeRepo(env: Record<string, string>): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "simplestack-test-"));
	fs.mkdirSync(path.join(root, "env"));
	fs.mkdirSync(path.join(root, "backend"));
	fs.mkdirSync(path.join(root, "frontend"));
	fs.writeFileSync(path.join(root, "backend", "go.mod"), "module x\n");
	fs.writeFileSync(path.join(root, "frontend", "package.json"), "{}\n");
	fs.writeFileSync(
		path.join(root, "env", "prod.env"),
		Object.entries(env)
			.map(([k, v]) => `${k}=${v}`)
			.join("\n"),
	);
	return root;
}

const noBundling = {
	appOptions: { context: { "aws:cdk:bundling-stacks": [] } },
};

function lambdaEnv(t: Template): Record<string, unknown> {
	const fns = t.findResources("AWS::Lambda::Function", {
		Properties: { Handler: "bootstrap" },
	});
	const [fn] = Object.values(fns);
	return fn.Properties.Environment.Variables;
}

test("requires APP_NAME", () => {
	const rootDir = fakeRepo({});
	assert.throws(
		() => createSimpleApp({ rootDir, ...noBundling }),
		/APP_NAME/,
	);
});

test("only the Base stack until the Cognito IDs are set", () => {
	const rootDir = fakeRepo({ APP_NAME: "Demo" });
	const { app, appStack } = createSimpleApp({ rootDir, ...noBundling });
	assert.equal(appStack, undefined);
	const ids = app.node.children.map((c) => c.node.id);
	assert.deepEqual(ids, ["Demo-Base"]);
	const base = Template.fromStack(
		app.node.findChild("Demo-Base") as cdk.Stack,
	);
	base.resourceCountIs("AWS::Cognito::UserPool", 1);
	base.resourceCountIs("AWS::Cognito::UserPoolIdentityProvider", 0);
	base.hasResourceProperties("AWS::Cognito::UserPoolDomain", {
		Domain: "demo-dev",
		// Managed login: needed for the frontend's prompt=login.
		ManagedLoginVersion: 2,
	});
	base.resourceCountIs("AWS::Cognito::ManagedLoginBranding", 1);
});

test("Google sign-in adds the IdP with email_verified mapped", () => {
	const rootDir = fakeRepo({ APP_NAME: "Demo", GOOGLE_CLIENT_ID: "g-id" });
	const { base } = createSimpleApp({ rootDir, ...noBundling });
	Template.fromStack(base).hasResourceProperties(
		"AWS::Cognito::UserPoolIdentityProvider",
		{
			ProviderName: "Google",
			AttributeMapping: { email_verified: "email_verified" },
		},
	);
});

test("AUTH_DOMAIN_NAME adds a custom sign-in domain next to the prefix one", () => {
	const rootDir = fakeRepo({
		APP_NAME: "Demo",
		DOMAIN_NAME: "example.com",
		HOSTED_ZONE_ID: "Z123",
		AUTH_DOMAIN_NAME: "auth.example.com",
	});
	const { base } = createSimpleApp({ rootDir, ...noBundling });
	const t = Template.fromStack(base);
	t.resourceCountIs("AWS::Cognito::UserPoolDomain", 2);
	t.hasResourceProperties("AWS::Cognito::UserPoolDomain", {
		Domain: "auth.example.com",
		ManagedLoginVersion: 2,
	});
	t.hasResourceProperties("AWS::CertificateManager::Certificate", {
		DomainName: "auth.example.com",
	});
	t.hasResourceProperties("AWS::Route53::RecordSet", {
		Name: "auth.example.com.",
		Type: "A",
		HostedZoneId: "Z123",
	});
	// The CognitoDomain output (COGNITO_DOMAIN) is the custom domain.
	const url = JSON.stringify(t.findOutputs("CognitoDomain"));
	assert.match(url, /AuthDomain/);
	assert.doesNotMatch(url, /amazoncognito/);
});

test("AUTH_DOMAIN_NAME must be under DOMAIN_NAME", () => {
	for (const env of <Record<string, string>[]>[
		{ AUTH_DOMAIN_NAME: "auth.example.com" },
		{ DOMAIN_NAME: "example.com", AUTH_DOMAIN_NAME: "auth.other.com" },
	]) {
		const rootDir = fakeRepo({ APP_NAME: "Demo", ...env });
		assert.throws(
			() => createSimpleApp({ rootDir, ...noBundling }),
			/AUTH_DOMAIN_NAME/,
		);
	}
});

test("App stack: API env, edge config, site function", () => {
	const rootDir = fakeRepo({
		APP_NAME: "Demo",
		...IDS,
		DOMAIN_NAME: "Example.com.",
		HOSTED_ZONE_ID: "Z123",
	});
	const { appStack } = createSimpleApp({
		rootDir,
		...noBundling,
		appProps: () => ({
			publicApiPrefixes: ["/api/public/"],
			api: { environment: { FEATURE_X: "on" } },
			site: { redirectExemptPaths: ["/sw.js"] },
		}),
	});
	assert.ok(appStack);
	assert.equal(appStack.appUrl, "https://example.com/");
	const t = Template.fromStack(appStack);

	const env = lambdaEnv(t);
	assert.equal(env.COGNITO_USER_POOL_ID, "us-east-1_TEST");
	assert.equal(env.COGNITO_CLIENT_ID, "client123");
	assert.equal(env.STORE, "dynamodb");
	assert.equal(env.FEATURE_X, "on");

	// The site function has the canonical host and the exempt paths baked in.
	const [cfFn] = Object.values(t.findResources("AWS::CloudFront::Function"));
	const code: string = cfFn.Properties.FunctionCode;
	assert.match(code, /var CANONICAL_HOST = "example.com";/);
	assert.match(code, /var REDIRECT_EXEMPT = \{"\/sw.js":"\/sw.js"\};/);

	t.hasResourceProperties("AWS::CloudFront::Distribution", {
		DistributionConfig: { Aliases: ["example.com", "www.example.com"] },
	});
	t.resourceCountIs("AWS::Route53::RecordSet", 4);
	t.hasOutput("AppUrl", { Value: "https://example.com/" });
});

test("edge auth bundle carries the public paths", () => {
	const rootDir = fakeRepo({ APP_NAME: "Demo", ...IDS });
	createSimpleApp({
		rootDir,
		...noBundling,
		appProps: () => ({ publicApiPrefixes: ["/api/public/"] }),
	});
	// edgeAuthBundle writes into a fresh temp dir; find the newest one.
	const dirs = fs
		.readdirSync(os.tmpdir())
		.filter((d) => d.startsWith("edge-auth-"))
		.map((d) => path.join(os.tmpdir(), d))
		.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
	const config = JSON.parse(
		fs.readFileSync(path.join(dirs[0], "config.json"), "utf8"),
	);
	assert.deepEqual(config, {
		userPoolId: "us-east-1_TEST",
		region: "us-east-1",
		publicPaths: ["/api/health", "/api/signup", "/api/login"],
		publicPrefixes: ["/api/public/"],
	});
});

class TablesStack extends AppStack {
	constructor(scope: cdk.App, id: string, props: AppStackProps) {
		super(scope, id, props);
		const users = new dynamodb.TableV2(this, "Users", {
			partitionKey: {
				name: "email",
				type: dynamodb.AttributeType.STRING,
			},
		});
		this.addTable("USERS_TABLE", users);
	}
}

/** Logical IDs of the API function's versions (the edge function has its own). */
function versionLogicalIds(t: Template): string[] {
	return Object.entries(t.findResources("AWS::Lambda::Version"))
		.filter(([, r]) =>
			/^Api[0-9A-F]{8}$/.test(r.Properties.FunctionName?.Ref ?? ""),
		)
		.map(([id]) => id);
}

test("addTable sets env, grants access, and moves the live version", () => {
	const rootDir = fakeRepo({ APP_NAME: "Demo", ...IDS });
	const plain = createSimpleApp({ rootDir, ...noBundling });
	const withTable = createSimpleApp({
		rootDir,
		...noBundling,
		createAppStack: (scope, id, props) => new TablesStack(scope, id, props),
	});
	const t = Template.fromStack(withTable.appStack!);

	const env = lambdaEnv(t);
	assert.ok(env.USERS_TABLE, "USERS_TABLE is set");
	t.hasOutput("UsersTableName", {});
	const policies = JSON.stringify(t.findResources("AWS::IAM::Policy"));
	assert.match(policies, /dynamodb:PutItem/);

	// Env added after the alias was created must still change the version:
	// currentVersion is computed at synth, not when it's first read.
	const before = versionLogicalIds(Template.fromStack(plain.appStack!));
	const after = versionLogicalIds(t);
	assert.equal(before.length, 1);
	assert.equal(after.length, 1);
	assert.notEqual(before[0], after[0]);
});

test("durable API gets a durable config", () => {
	const rootDir = fakeRepo({ APP_NAME: "Demo", ...IDS });
	const { appStack } = createSimpleApp({
		rootDir,
		...noBundling,
		appProps: () => ({ api: { durable: true } }),
	});
	const [fn] = Object.values(
		Template.fromStack(appStack!).findResources("AWS::Lambda::Function", {
			Properties: { Handler: "bootstrap" },
		}),
	);
	assert.ok(fn.Properties.DurableConfig, "DurableConfig is set");
});

test("originSecret: CloudFront sends the header; require also sets the API env", () => {
	const synth = (originSecret?: "send" | "require") => {
		const rootDir = fakeRepo({ APP_NAME: "Demo", ...IDS });
		const { appStack } = createSimpleApp({
			rootDir,
			...noBundling,
			appProps: () => ({ api: { originSecret } }),
		});
		return Template.fromStack(appStack!);
	};
	const originHeaders = (t: Template) => {
		const [dist] = Object.values(
			t.findResources("AWS::CloudFront::Distribution"),
		);
		const api = dist.Properties.DistributionConfig.Origins.find(
			(o: { CustomOriginConfig?: unknown }) => o.CustomOriginConfig,
		);
		return api.OriginCustomHeaders ?? [];
	};

	const off = synth();
	off.resourceCountIs("AWS::SecretsManager::Secret", 0);
	assert.deepEqual(originHeaders(off), []);
	assert.equal(lambdaEnv(off).ORIGIN_VERIFY_SECRET, undefined);

	const send = synth("send");
	send.resourceCountIs("AWS::SecretsManager::Secret", 1);
	const [header] = originHeaders(send);
	assert.equal(header.HeaderName, "X-Origin-Verify");
	// A dynamic reference, resolved at deploy: the value isn't in the template.
	assert.match(JSON.stringify(header.HeaderValue), /resolve:secretsmanager/);
	assert.equal(lambdaEnv(send).ORIGIN_VERIFY_SECRET, undefined);

	const require = synth("require");
	assert.deepEqual(
		lambdaEnv(require).ORIGIN_VERIFY_SECRET,
		originHeaders(require)[0].HeaderValue,
	);
});
