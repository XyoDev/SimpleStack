import * as cdk from "aws-cdk-lib";
import * as acm from "aws-cdk-lib/aws-certificatemanager";
import * as cognito from "aws-cdk-lib/aws-cognito";
import * as route53 from "aws-cdk-lib/aws-route53";
import * as targets from "aws-cdk-lib/aws-route53-targets";
import { Construct } from "constructs";

export interface BaseStackProps extends cdk.StackProps {
	/** Adds Google sign-in when set. */
	googleClientId?: string;
	/**
	 * Secrets Manager secret holding the Google client secret (plain string).
	 */
	googleClientSecretName: string;
	/** Must be unique in the region. */
	cognitoDomainPrefix: string;
	/**
	 * The OAuth callback and logout URL. Empty until the App stack's first
	 * deploy, unless DOMAIN_NAME is set.
	 */
	appUrl?: string;
	/** http://localhost:5173/ is always included. */
	extraCallbackUrls?: string[];
	/**
	 * Custom sign-in domain, e.g. auth.<DOMAIN_NAME>. Cognito needs the parent
	 * domain's A record (App stack) first, so leave it out of a new domain's
	 * first deploy.
	 */
	authDomain?: { name: string; zoneName: string; hostedZoneId?: string };
}

/**
 * Cognito: the user pool, Google sign-in, domains and web client. Deployed
 * first; its outputs go into env/prod.env.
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
						// Required: the Go verifier rejects unverified emails.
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
			// The classic hosted UI ignores the `prompt` the frontend sends.
			managedLoginVersion:
				cognito.ManagedLoginVersion.NEWER_MANAGED_LOGIN,
		});
		this.cognitoDomainUrl = domain.baseUrl();

		// The prefix domain stays, so Google's old redirect URI keeps working.
		if (props.authDomain) {
			const { name, zoneName, hostedZoneId } = props.authDomain;
			const zone = hostedZoneId
				? route53.HostedZone.fromHostedZoneAttributes(this, "Zone", {
						hostedZoneId,
						zoneName,
					})
				: route53.HostedZone.fromLookup(this, "Zone", {
						domainName: zoneName,
					});
			const certificate = new acm.Certificate(this, "AuthCertificate", {
				domainName: name,
				validation: acm.CertificateValidation.fromDns(zone),
			});
			const authDomain = this.userPool.addDomain("AuthDomain", {
				customDomain: { domainName: name, certificate },
				managedLoginVersion:
					cognito.ManagedLoginVersion.NEWER_MANAGED_LOGIN,
			});
			new route53.ARecord(this, "AuthDomainA", {
				zone,
				recordName: name,
				target: route53.RecordTarget.fromAlias(
					new targets.UserPoolDomainTarget(authDomain),
				),
			});
			this.cognitoDomainUrl = authDomain.baseUrl();
		}

		// Here rather than in the App stack, to avoid a dependency cycle.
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

		// Managed login shows an error page without branding.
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
