import * as path from "node:path";
import * as cdk from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import type * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as targets from "aws-cdk-lib/aws-route53-targets";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";
import type { BaseStack } from "./base-stack";
import { edgeAuthBundle, siteRequestCode } from "./edge";
import { frontendAssetOptions } from "./frontend-build";
import { goAssetOptions } from "./go-build";

export const API_PREFIX = "/api";

/**
 * Keep in sync with the backend's public routes (PublicRoutes in go/accounts).
 */
export const DEFAULT_PUBLIC_API_PATHS = [
	"/api/health",
	"/api/signup",
	"/api/login",
];

export const DEFAULT_CSP = [
	"object-src 'none'",
	"base-uri 'self'",
	"frame-ancestors 'none'",
];

export interface AppStackProps extends cdk.StackProps {
	base: BaseStack;
	/**
	 * Base stack outputs. Plain strings, as the pool ID is baked into the edge
	 * function.
	 */
	cognito: {
		userPoolId: string;
		clientId: string;
		/** Defaults to the Base stack's domain. */
		domain?: string;
	};
	/** Stamped into the Go binary; see resolveVersion(). */
	version: string;
	/** Repo root, holding backend/ and frontend/. */
	rootDir: string;
	backendDir?: string;
	frontendDir?: string;
	googleClientId?: string;
	/**
	 * Served at the apex; www redirects to it. The Route 53 zone must exist;
	 * hostedZoneId skips the lookup.
	 */
	domain?: { name: string; hostedZoneId?: string };
	/** Exact paths served without a token. Default DEFAULT_PUBLIC_API_PATHS. */
	publicApiPaths?: string[];
	/** Path prefixes served without a token, e.g. "/api/public/". */
	publicApiPrefixes?: string[];
	api?: {
		/** Default "./cmd/lambda". */
		pkg?: string;
		memorySize?: number;
		/** Default 30 seconds. */
		timeout?: cdk.Duration;
		/**
		 * Needs lambdarun.StartDurable in cmd/lambda. Changing it later
		 * replaces the function.
		 */
		durable?: boolean;
		environment?: Record<string, string>;
		/**
		 * Stops callers skipping CloudFront through the public Function URL.
		 * "send" adds a secret header; "require" also refuses requests without
		 * it. On a live app, deploy "send" first: the header takes minutes to
		 * reach every edge location.
		 */
		originSecret?: "send" | "require";
	};
	site?: {
		/**
		 * Extra /config.json fields. Pass the same to localConfig({ extra }).
		 */
		config?: Record<string, unknown>;
		/** Origins the site may embed (frame-src). */
		frameSources?: string[];
		/** Replaces DEFAULT_CSP; frameSources are still added. */
		contentSecurityPolicy?: string[];
		/**
		 * Paths other hosts serve instead of redirecting. A map serves another
		 * file: { "/sw.js": "/sw-remove.js" }.
		 */
		redirectExemptPaths?: string[] | Record<string, string>;
		/** Besides /, /index.html and /config.json. */
		invalidationPaths?: string[];
	};
}

/**
 * The Go API, the site and CloudFront. Subclass it to add tables and buckets.
 */
export class AppStack extends cdk.Stack {
	readonly api: lambda.Function;
	readonly apiAlias: lambda.Alias;
	readonly siteBucket: s3.Bucket;
	readonly distribution: cloudfront.Distribution;
	/** Ends with a slash. */
	readonly appUrl: string;

	constructor(scope: Construct, id: string, props: AppStackProps) {
		super(scope, id, props);
		const { base, cognito } = props;
		const backendDir =
			props.backendDir ?? path.join(props.rootDir, "backend");
		const frontendDir =
			props.frontendDir ?? path.join(props.rootDir, "frontend");

		this.api = new lambda.Function(this, "Api", {
			runtime: lambda.Runtime.PROVIDED_AL2023,
			architecture: lambda.Architecture.ARM_64,
			handler: "bootstrap",
			// Unchanged sources keep the same asset hash, so no new version is
			// published.
			code: lambda.Code.fromAsset(
				backendDir,
				goAssetOptions({
					backendDir,
					version: props.version,
					binaries: [
						{
							pkg: props.api?.pkg ?? "./cmd/lambda",
							goarch: "arm64",
							out: "bootstrap",
							tags: ["lambda.norpc"],
							lambdaZip: "lambda.zip",
						},
					],
				}),
			),
			memorySize: props.api?.memorySize ?? 256,
			timeout: props.api?.timeout ?? cdk.Duration.seconds(30),
			...(props.api?.durable && {
				durableConfig: {
					executionTimeout: cdk.Duration.minutes(15),
					retentionPeriod: cdk.Duration.days(7),
				},
			}),
			logGroup: new logs.LogGroup(this, "ApiLogs", {
				retention: logs.RetentionDays.ONE_MONTH,
				removalPolicy: cdk.RemovalPolicy.DESTROY,
			}),
			environment: {
				APP_ENV: "production",
				STORE: "dynamodb",
				COGNITO_REGION: this.region,
				COGNITO_USER_POOL_ID: cognito.userPoolId,
				COGNITO_CLIENT_ID: cognito.clientId,
				GOOGLE_CLIENT_ID: props.googleClientId ?? "",
				API_PREFIX,
				...props.api?.environment,
			},
		});

		// Durable functions must be invoked by a qualified ARN, hence the
		// alias.
		this.apiAlias = new lambda.Alias(this, "ApiLive", {
			aliasName: "live",
			version: this.api.currentVersion,
		});
		const fnUrl = this.apiAlias.addFunctionUrl({
			authType: lambda.FunctionUrlAuthType.NONE,
		});

		// Origin access control would replace the Authorization header, so a
		// shared secret proves a request came through CloudFront. It is
		// resolved at deploy time and never in the template.
		let originHeaders: Record<string, string> | undefined;
		if (props.api?.originSecret) {
			const secret = new secretsmanager.Secret(this, "OriginSecret", {
				description: `${this.stackName}: header CloudFront sends to the API (X-Origin-Verify)`,
				generateSecretString: {
					excludePunctuation: true,
					passwordLength: 48,
				},
				removalPolicy: cdk.RemovalPolicy.DESTROY,
			});
			const value = secret.secretValue.unsafeUnwrap();
			originHeaders = { "X-Origin-Verify": value };
			if (props.api.originSecret === "require")
				this.api.addEnvironment("ORIGIN_VERIFY_SECRET", value);
		}

		const edgeAuth = new cloudfront.experimental.EdgeFunction(
			this,
			"EdgeAuth",
			{
				runtime: lambda.Runtime.NODEJS_22_X,
				handler: "auth.handler",
				code: lambda.Code.fromAsset(
					edgeAuthBundle({
						userPoolId: cognito.userPoolId,
						region: this.region,
						publicPaths:
							props.publicApiPaths ?? DEFAULT_PUBLIC_API_PATHS,
						publicPrefixes: props.publicApiPrefixes ?? [],
					}),
				),
				memorySize: 128,
				timeout: cdk.Duration.seconds(5),
			},
		);

		this.siteBucket = new s3.Bucket(this, "Site", {
			blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
			enforceSSL: true,
			encryption: s3.BucketEncryption.S3_MANAGED,
			removalPolicy: cdk.RemovalPolicy.DESTROY,
			autoDeleteObjects: true,
		});

		const domain = props.domain;
		let zone: route53.IHostedZone | undefined;
		let certificate: acm.ICertificate | undefined;
		if (domain) {
			zone = domain.hostedZoneId
				? route53.HostedZone.fromHostedZoneAttributes(this, "Zone", {
						hostedZoneId: domain.hostedZoneId,
						zoneName: domain.name,
					})
				: route53.HostedZone.fromLookup(this, "Zone", {
						domainName: domain.name,
					});
			certificate = new acm.Certificate(this, "SiteCertificate", {
				domainName: domain.name,
				subjectAlternativeNames: [`www.${domain.name}`],
				validation: acm.CertificateValidation.fromDns(zone),
			});
		}

		// See edge/site-request.js.
		const spaRewrite = new cloudfront.Function(this, "SpaRewrite", {
			runtime: cloudfront.FunctionRuntime.JS_2_0,
			code: cloudfront.FunctionCode.fromInline(
				siteRequestCode(
					domain?.name,
					props.site?.redirectExemptPaths ?? [],
				),
			),
		});

		// Paths can carry secrets (share tokens): keep them out of Referer.
		const csp = [
			...(props.site?.frameSources?.length
				? [`frame-src ${props.site.frameSources.join(" ")}`]
				: []),
			...(props.site?.contentSecurityPolicy ?? DEFAULT_CSP),
		];
		const siteHeaders = new cloudfront.ResponseHeadersPolicy(
			this,
			"SiteHeaders",
			{
				securityHeadersBehavior: {
					contentSecurityPolicy: {
						contentSecurityPolicy: csp.join("; "),
						override: true,
					},
					contentTypeOptions: { override: true },
					frameOptions: {
						frameOption: cloudfront.HeadersFrameOption.DENY,
						override: true,
					},
					referrerPolicy: {
						referrerPolicy:
							cloudfront.HeadersReferrerPolicy
								.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
						override: true,
					},
					strictTransportSecurity: {
						accessControlMaxAge: cdk.Duration.days(365),
						includeSubdomains: true,
						override: true,
					},
				},
			},
		);

		// Authorization is only forwarded if it's in the cache key. TTLs of 0
		// turn caching off.
		const apiCachePolicy = new cloudfront.CachePolicy(
			this,
			"ApiCachePolicy",
			{
				defaultTtl: cdk.Duration.seconds(0),
				minTtl: cdk.Duration.seconds(0),
				maxTtl: cdk.Duration.seconds(1),
				headerBehavior:
					cloudfront.CacheHeaderBehavior.allowList("Authorization"),
				queryStringBehavior: cloudfront.CacheQueryStringBehavior.all(),
				cookieBehavior: cloudfront.CacheCookieBehavior.none(),
			},
		);

		this.distribution = new cloudfront.Distribution(this, "Cdn", {
			defaultRootObject: "index.html",
			...(domain && {
				domainNames: [domain.name, `www.${domain.name}`],
				certificate,
			}),
			defaultBehavior: {
				origin: origins.S3BucketOrigin.withOriginAccessControl(
					this.siteBucket,
				),
				viewerProtocolPolicy:
					cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
				cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
				responseHeadersPolicy: siteHeaders,
				functionAssociations: [
					{
						function: spaRewrite,
						eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
					},
				],
			},
			additionalBehaviors: {
				[`${API_PREFIX}/*`]: {
					origin: new origins.FunctionUrlOrigin(fnUrl, {
						customHeaders: originHeaders,
					}),
					viewerProtocolPolicy:
						cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
					allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
					cachePolicy: apiCachePolicy,
					// Function URLs reject a forwarded Host header.
					originRequestPolicy:
						cloudfront.OriginRequestPolicy
							.ALL_VIEWER_EXCEPT_HOST_HEADER,
					responseHeadersPolicy:
						cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
					edgeLambdas: [
						{
							functionVersion: edgeAuth.currentVersion,
							eventType:
								cloudfront.LambdaEdgeEventType.VIEWER_REQUEST,
						},
					],
				},
			},
		});

		if (domain && zone) {
			const target = route53.RecordTarget.fromAlias(
				new targets.CloudFrontTarget(this.distribution),
			);
			for (const [rid, recordName] of [
				["Apex", domain.name],
				["Www", `www.${domain.name}`],
			]) {
				new route53.ARecord(this, `${rid}A`, {
					zone,
					recordName,
					target,
				});
				new route53.AaaaRecord(this, `${rid}Aaaa`, {
					zone,
					recordName,
					target,
				});
			}
		}

		this.appUrl = domain
			? `https://${domain.name}/`
			: `https://${this.distribution.distributionDomainName}/`;

		const siteSource = s3deploy.Source.asset(
			frontendDir,
			frontendAssetOptions(frontendDir),
		);

		// Hashed assets first and never pruned, so open tabs can still load the
		// previous build's chunks.
		const siteAssets = new s3deploy.BucketDeployment(this, "SiteAssets", {
			destinationBucket: this.siteBucket,
			sources: [siteSource],
			exclude: ["*"],
			include: ["assets/*"],
			prune: false,
			cacheControl: [
				s3deploy.CacheControl.setPublic(),
				s3deploy.CacheControl.maxAge(cdk.Duration.days(365)),
				s3deploy.CacheControl.immutable(),
			],
			memoryLimit: 512,
		});

		// Then the root files, always revalidated and invalidated.
		const siteRoot = new s3deploy.BucketDeployment(this, "SiteRoot", {
			destinationBucket: this.siteBucket,
			sources: [
				siteSource,
				s3deploy.Source.jsonData("config.json", {
					// Keep in sync with baseConfig() in vite/index.mjs.
					apiBaseUrl: API_PREFIX,
					cognitoAuthority: `https://cognito-idp.${this.region}.amazonaws.com/${cognito.userPoolId}`,
					cognitoClientId: cognito.clientId,
					cognitoDomain: cognito.domain ?? base.cognitoDomainUrl,
					googleEnabled: base.googleEnabled,
					...props.site?.config,
				}),
			],
			exclude: ["assets/*"], // also protects assets/ from this deployment's prune
			prune: true,
			cacheControl: [s3deploy.CacheControl.noCache()],
			distribution: this.distribution,
			distributionPaths: [
				"/",
				"/index.html",
				"/config.json",
				...(props.site?.invalidationPaths ?? []),
			],
			memoryLimit: 512,
		});
		siteRoot.node.addDependency(siteAssets);

		new cdk.CfnOutput(this, "AppUrl", { value: this.appUrl });
		new cdk.CfnOutput(this, "SiteBucketName", {
			value: this.siteBucket.bucketName,
		});
		new cdk.CfnOutput(this, "DistributionId", {
			value: this.distribution.distributionId,
		});
		new cdk.CfnOutput(this, "DistributionDomainName", {
			value: this.distribution.distributionDomainName,
		});
		new cdk.CfnOutput(this, "FunctionUrl", { value: fnUrl.url });
	}

	/** Gives the API read/write access and the table's name in envVar. */
	addTable(envVar: string, table: dynamodb.ITableV2 | dynamodb.ITable) {
		this.api.addEnvironment(envVar, table.tableName);
		table.grantReadWriteData(this.api);
		// USERS_TABLE -> UsersTableName
		const outputId = envVar
			.toLowerCase()
			.split(/[^a-z0-9]+/)
			.filter(Boolean)
			.map((w) => w[0].toUpperCase() + w.slice(1))
			.join("");
		new cdk.CfnOutput(this, `${outputId}Name`, { value: table.tableName });
	}
}
