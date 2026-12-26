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

/** Every API route is under this prefix: CloudFront sends /api/* to the Lambda. */
export const API_PREFIX = "/api";

/**
 * Public API routes of the shared Go accounts package (go/accounts) plus the
 * health check. Must match the routes the backend serves without a token.
 */
export const DEFAULT_PUBLIC_API_PATHS = [
	"/api/health",
	"/api/signup",
	"/api/login",
];

/** Security headers for the site, unless `site.contentSecurityPolicy` replaces them. */
export const DEFAULT_CSP = [
	"object-src 'none'",
	"base-uri 'self'",
	"frame-ancestors 'none'",
];

export interface AppStackProps extends cdk.StackProps {
	base: BaseStack;
	/**
	 * Cognito IDs from env/prod.env (Base stack outputs). Plain strings, not
	 * cross-stack references: the pool ID is baked into the edge function.
	 */
	cognito: {
		userPoolId: string;
		clientId: string;
		/** Hosted UI base URL; defaults to the Base stack's domain. */
		domain?: string;
	};
	/** Version stamped into the Go binary (git SHA); see resolveVersion(). */
	version: string;
	/**
	 * Repo root. The Go module is built from <rootDir>/backend and the Vite
	 * app from <rootDir>/frontend unless backendDir / frontendDir are set.
	 */
	rootDir: string;
	backendDir?: string;
	frontendDir?: string;
	googleClientId?: string;
	/**
	 * Custom domain for the site (DOMAIN_NAME in env/prod.env), served at the
	 * apex with www redirecting to it. The Route 53 hosted zone must already
	 * exist in this account; hostedZoneId skips the lookup.
	 */
	domain?: { name: string; hostedZoneId?: string };
	/** Routes served without a token (exact). Default DEFAULT_PUBLIC_API_PATHS. */
	publicApiPaths?: string[];
	/** Route prefixes served without a token, e.g. "/api/public/". Default none. */
	publicApiPrefixes?: string[];
	api?: {
		/** Go package of the Lambda entry point. Default "./cmd/lambda". */
		pkg?: string;
		memorySize?: number;
		/** Default 30 seconds. */
		timeout?: cdk.Duration;
		/**
		 * Run as a Lambda durable function. cmd/lambda must then call
		 * lambdarun.StartDurable, else lambdarun.Start. Can only be chosen
		 * when the function is created: changing it later replaces it.
		 */
		durable?: boolean;
		/** Extra environment variables for the API function. */
		environment?: Record<string, string>;
		/**
		 * Keeps callers from skipping CloudFront (and its Lambda@Edge token
		 * check) by calling the public Function URL directly. CloudFront sends
		 * a generated secret (Secrets Manager) in the X-Origin-Verify header.
		 *
		 *   "send"     CloudFront adds the header; the API doesn't check it.
		 *   "require"  also sets ORIGIN_VERIFY_SECRET on the API, and
		 *              lambdarun.Handler then answers 403 without the header.
		 *
		 * Turn it on with "send", deploy, then switch to "require": a
		 * distribution change takes minutes to reach every edge location, so
		 * requiring the header in the same deploy refuses API calls until it
		 * has. A new app can start with "require".
		 */
		originSecret?: "send" | "require";
	};
	site?: {
		/** Extra /config.json fields; pass the same to localConfig({ extra }) in vite.config.ts. */
		config?: Record<string, unknown>;
		/** Origins the site may frame (frame-src), e.g. embedded players. */
		frameSources?: string[];
		/** Replaces DEFAULT_CSP (frame-src from frameSources is still added). */
		contentSecurityPolicy?: string[];
		/**
		 * Paths served on every host without the canonical-host redirect. A
		 * map serves another file on the other hosts: { "/sw.js":
		 * "/sw-remove.js" } gives them a worker that removes itself.
		 */
		redirectExemptPaths?: string[] | Record<string, string>;
		/** Extra paths to invalidate on each deploy, besides /, /index.html and /config.json. */
		invalidationPaths?: string[];
	};
}

/**
 * Request flow:
 *
 *   <domain>, www.<domain> -> Route 53 alias records -> CloudFront (ACM cert)
 *
 *   /*      -> CloudFront -> (site request fn: www redirect, SPA rewrite) -> S3 site bucket (OAC)
 *   /api/*  -> CloudFront -> Lambda@Edge auth (viewer-request; public paths pass)
 *                        -> Function URL on alias "live" -> Go/Gin function
 *
 * App data (tables, buckets) is added by subclassing:
 *
 *   class MyAppStack extends AppStack {
 *     constructor(scope: Construct, id: string, props: AppStackProps) {
 *       super(scope, id, props);
 *       this.addTable("USERS_TABLE", new dynamodb.TableV2(this, "Users", {...}));
 *     }
 *   }
 */
export class AppStack extends cdk.Stack {
	/** The Go API function; add environment and grants to it. */
	readonly api: lambda.Function;
	readonly apiAlias: lambda.Alias;
	readonly siteBucket: s3.Bucket;
	readonly distribution: cloudfront.Distribution;
	/** https://<domain>/ or https://<cloudfront name>/ */
	readonly appUrl: string;

	constructor(scope: Construct, id: string, props: AppStackProps) {
		super(scope, id, props);
		const { base, cognito } = props;
		const backendDir =
			props.backendDir ?? path.join(props.rootDir, "backend");
		const frontendDir =
			props.frontendDir ?? path.join(props.rootDir, "frontend");

		// ---- Backend: Go function -------------------------------------------
		this.api = new lambda.Function(this, "Api", {
			runtime: lambda.Runtime.PROVIDED_AL2023,
			architecture: lambda.Architecture.ARM_64,
			handler: "bootstrap",
			// Compiled at synth time (local Go, or Docker fallback) and
			// uploaded by CDK to its S3 asset bucket. Unchanged sources keep
			// the same asset hash, so no new Lambda version is published.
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
			// CDK also attaches AWSLambdaBasicDurableExecutionRolePolicy.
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

		// The Function URL is on an alias that moves on every deploy (durable
		// functions must be invoked by a qualified ARN).
		this.apiAlias = new lambda.Alias(this, "ApiLive", {
			aliasName: "live",
			version: this.api.currentVersion,
		});
		const fnUrl = this.apiAlias.addFunctionUrl({
			authType: lambda.FunctionUrlAuthType.NONE,
		});

		// Origin secret: the Function URL can't sit behind CloudFront's origin
		// access control (it would replace the Authorization header that
		// carries the user's token), so a shared secret proves a request came
		// through CloudFront. Both resolve it at deploy time with a dynamic
		// reference; it is never in the template.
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

		// ---- Edge auth (Lambda@Edge) ---------------------------------------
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

		// ---- Frontend -------------------------------------------------------
		this.siteBucket = new s3.Bucket(this, "Site", {
			blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
			enforceSSL: true,
			encryption: s3.BucketEncryption.S3_MANAGED,
			removalPolicy: cdk.RemovalPolicy.DESTROY,
			autoDeleteObjects: true,
		});

		// ---- Custom domain: certificate + hosted zone ----------------------
		// CloudFront certificates must be in us-east-1, where this stack is.
		// DNS validation adds its CNAME records to the zone automatically.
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

		// Redirects www (and the cloudfront.net name) to the domain, and
		// client-side routes to index.html. See edge/site-request.js.
		const spaRewrite = new cloudfront.Function(this, "SpaRewrite", {
			runtime: cloudfront.FunctionRuntime.JS_2_0,
			code: cloudfront.FunctionCode.fromInline(
				siteRequestCode(
					domain?.name,
					props.site?.redirectExemptPaths ?? [],
				),
			),
		});

		// strict-origin-when-cross-origin keeps paths (which may carry
		// secrets, such as share tokens) from reaching other sites.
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

		// Authorization must be part of the cache key to be forwarded to a
		// custom origin; TTLs of 0 keep responses effectively uncached.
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
					// Function URLs reject a forwarded viewer Host header.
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

		// ---- DNS: apex + www -> CloudFront (IPv4 and IPv6 aliases) --------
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

		// ---- Frontend build -> site bucket ----------------------------------
		// CDK runs the Vite build during synth (frontend-build.ts). The build
		// is environment-independent; settings from env/prod.env are written
		// as /config.json here (vite dev serves env/local.env the same way,
		// via simplestack/vite).
		const siteSource = s3deploy.Source.asset(
			frontendDir,
			frontendAssetOptions(frontendDir),
		);

		// 1) Hashed assets first, immutable, never pruned: tabs still running
		//    the previous build can keep lazy-loading its chunks.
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

		// 2) index.html + config.json + other root files, always revalidated,
		//    then invalidate CloudFront so the new build is served right away.
		const siteRoot = new s3deploy.BucketDeployment(this, "SiteRoot", {
			destinationBucket: this.siteBucket,
			sources: [
				siteSource,
				s3deploy.Source.jsonData("config.json", {
					// Same fields as baseConfig() in vite/index.mjs.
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

	/**
	 * Gives the API a DynamoDB table: its name in environment variable
	 * `envVar`, read/write access, and a stack output.
	 */
	addTable(envVar: string, table: dynamodb.ITableV2 | dynamodb.ITable) {
		this.api.addEnvironment(envVar, table.tableName);
		table.grantReadWriteData(this.api);
		// USERS_TABLE -> output UsersTableName
		const outputId = envVar
			.toLowerCase()
			.split(/[^a-z0-9]+/)
			.filter(Boolean)
			.map((w) => w[0].toUpperCase() + w.slice(1))
			.join("");
		new cdk.CfnOutput(this, `${outputId}Name`, { value: table.tableName });
	}
}
