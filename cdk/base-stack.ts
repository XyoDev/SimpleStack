import * as cdk from "aws-cdk-lib";
import * as cognito from "aws-cdk-lib/aws-cognito";
import { Construct } from "constructs";

export interface BaseStackProps extends cdk.StackProps {
	/** Google OAuth client ID. When set, Google is added as a Cognito IdP. */
	googleClientId?: string;
	/** Secrets Manager secret name holding the Google OAuth client secret (plain string). */
	googleClientSecretName: string;
	/** Cognito hosted UI domain prefix (must be unique in the region). */
	cognitoDomainPrefix: string;
	/**
	 * Public URL of the app (CloudFront or custom domain), used as the OAuth
	 * callback/logout URL. APP_URL in env/prod.env; empty until the App stack
	 * has been deployed once (unless DOMAIN_NAME is set).
	 */
	appUrl?: string;
	/** Extra callback/logout URLs. http://localhost:5173/ (vite dev) is always included. */
	extraCallbackUrls?: string[];
}

/**
 * Long-lived resources the App stack depends on: the Cognito user pool, its
 * Google IdP (optional) and hosted UI domain, and the web app client.
 *
 * Deployed first, because the Lambda@Edge authorizer in the App stack needs
 * the concrete user pool ID baked into its code (no env vars at the edge);
 * the IDs are copied from this stack's outputs into env/prod.env.
 *
 * Subclass it to add other long-lived resources (buckets, IAM users).
 */
export class BaseStack extends cdk.Stack {
	readonly userPool: cognito.UserPool;
	readonly userPoolClient: cognito.UserPoolClient;
	readonly cognitoDomainUrl: string;
	readonly googleEnabled: boolean;

	constructor(scope: Construct, id: string, props: BaseStackProps) {
		super(scope, id, props);

		this.userPool = new cognito.UserPool(this, "UserPool", {
			selfSignUpEnabled: true,
			signInAliases: { email: true },
			autoVerify: { email: true },
			standardAttributes: {
				email: { required: true, mutable: true },
				givenName: { required: false, mutable: true },
				familyName: { required: false, mutable: true },
			},
			accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
			removalPolicy: cdk.RemovalPolicy.RETAIN,
		});

		this.googleEnabled = !!props.googleClientId;
		let google: cognito.UserPoolIdentityProviderGoogle | undefined;
		if (props.googleClientId) {
			google = new cognito.UserPoolIdentityProviderGoogle(
				this,
				"Google",
				{
					userPool: this.userPool,
					clientId: props.googleClientId,
					clientSecretValue: cdk.SecretValue.secretsManager(
						props.googleClientSecretName,
					),
					scopes: ["openid", "email", "profile"],
					attributeMapping: {
						email: cognito.ProviderAttribute.GOOGLE_EMAIL,
						// The Go verifier rejects tokens without a verified
						// email, so this mapping is required for Google users.
						emailVerified:
							cognito.ProviderAttribute.GOOGLE_EMAIL_VERIFIED,
						givenName: cognito.ProviderAttribute.GOOGLE_GIVEN_NAME,
						familyName:
							cognito.ProviderAttribute.GOOGLE_FAMILY_NAME,
					},
				},
			);
		}

		const domain = this.userPool.addDomain("Domain", {
			cognitoDomain: { domainPrefix: props.cognitoDomainPrefix },
			// Managed login, not the classic hosted UI: only managed login
			// honors the `prompt` the frontend sends, which makes signing in
			// after signing out ask again instead of reusing the old session.
			managedLoginVersion:
				cognito.ManagedLoginVersion.NEWER_MANAGED_LOGIN,
		});
		this.cognitoDomainUrl = domain.baseUrl();

		// Public SPA client (PKCE, no secret).
		// Lives here rather than in the App stack to avoid a cycle:
		// Lambda env -> client ID -> callback URL -> CloudFront -> Lambda.
		const appUrls = [
			"http://localhost:5173/",
			...(props.extraCallbackUrls ?? []),
		];
		if (props.appUrl) appUrls.unshift(props.appUrl.replace(/\/?$/, "/"));
		this.userPoolClient = this.userPool.addClient("WebClient", {
			generateSecret: false,
			authFlows: { userSrp: true },
			oAuth: {
				flows: { authorizationCodeGrant: true },
				scopes: [
					cognito.OAuthScope.OPENID,
					cognito.OAuthScope.EMAIL,
					cognito.OAuthScope.PROFILE,
					cognito.OAuthScope.COGNITO_ADMIN,
				],
				callbackUrls: appUrls,
				logoutUrls: appUrls,
			},
			supportedIdentityProviders: [
				cognito.UserPoolClientIdentityProvider.COGNITO,
				...(google
					? [cognito.UserPoolClientIdentityProvider.GOOGLE]
					: []),
			],
			idTokenValidity: cdk.Duration.hours(1),
			accessTokenValidity: cdk.Duration.hours(1),
			refreshTokenValidity: cdk.Duration.days(30),
		});
		if (google) this.userPoolClient.node.addDependency(google);

		// Managed login shows an error page for a client without branding;
		// this is Cognito's default look.
		new cognito.CfnManagedLoginBranding(this, "WebClientBranding", {
			userPoolId: this.userPool.userPoolId,
			clientId: this.userPoolClient.userPoolClientId,
			useCognitoProvidedValues: true,
		});

		new cdk.CfnOutput(this, "UserPoolId", {
			value: this.userPool.userPoolId,
		});
		new cdk.CfnOutput(this, "UserPoolClientId", {
			value: this.userPoolClient.userPoolClientId,
		});
		new cdk.CfnOutput(this, "CognitoDomain", {
			value: this.cognitoDomainUrl,
		});
		new cdk.CfnOutput(this, "CallbackAppUrl", {
			value: props.appUrl || "none",
		});
		new cdk.CfnOutput(this, "GoogleEnabled", {
			value: String(this.googleEnabled),
		});
	}
}
