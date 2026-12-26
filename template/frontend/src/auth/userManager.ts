import {
	UserManager,
	WebStorageStateStore,
	User as OidcUser,
} from "oidc-client-ts";
import { appConfig, appHost } from "../config";
import type { User } from "../redux/userSlice";

let manager: UserManager | undefined;

/**
 * Cognito OIDC (authorization code + PKCE). Created after config loads.
 * The scopes must be a subset of the app client's allowed OAuth scopes
 * (infra/lib/base-stack.ts), or Cognito answers invalid_scope. With openid the
 * ID token carries every attribute the client can read (email, name).
 */
export function userManager(): UserManager {
	if (!manager) {
		const cfg = appConfig();
		manager = new UserManager({
			authority: cfg.cognitoAuthority,
			client_id: cfg.cognitoClientId,
			redirect_uri: appHost(),
			response_type: "code",
			scope: "openid aws.cognito.signin.user.admin",
			userStore: new WebStorageStateStore({ store: window.localStorage }),
		});
	}
	return manager;
}

export const googleEnabled = () => appConfig().googleEnabled;

/**
 * Cognito managed login (email/password sign-in and sign-up). prompt=login
 * asks for the password even if Cognito still has a session from before
 * signing out.
 */
export const signIn = () => userManager().signinRedirect({ prompt: "login" });

/**
 * Skip managed login and go straight to Google via the Cognito Google IdP.
 * Cognito's /logout doesn't end the Google session, so select_account makes
 * Google show its account chooser instead of signing straight back in.
 * (Google doesn't accept prompt=login, which Cognito would pass on.)
 */
export const signInWithGoogle = () =>
	userManager().signinRedirect({
		prompt: "select_account",
		extraQueryParams: { identity_provider: "Google" },
	});

export async function signOut() {
	// /logout doesn't revoke the refresh token. Sign out even if this fails.
	await userManager()
		.revokeTokens(["refresh_token"])
		.catch((e: unknown) => console.warn("Token revocation failed:", e));
	await userManager().removeUser();
	const { cognitoDomain, cognitoClientId } = appConfig();
	window.location.href = `${cognitoDomain}/logout?client_id=${cognitoClientId}&logout_uri=${encodeURIComponent(appHost())}`;
}

/**
 * The external identity provider a Cognito user signed in with, from the ID
 * token's "identities" claim (an array, or a JSON string of one, on federated
 * users; absent for username/password users). Returns "Cognito" when absent.
 */
export function identityProvider(profile: Record<string, unknown>): string {
	let ids = profile.identities;
	if (typeof ids === "string") {
		try {
			ids = JSON.parse(ids);
		} catch {
			return "Cognito";
		}
	}
	const first = Array.isArray(ids)
		? (ids[0] as { providerName?: unknown } | undefined)
		: undefined;
	return typeof first?.providerName === "string" && first.providerName
		? first.providerName
		: "Cognito";
}

export const toAppUser = (u: OidcUser): User => ({
	userId: u.profile.email!,
	idToken: u.id_token,
	sessionToken: u.access_token,
	refreshToken: u.refresh_token ?? undefined,
	username: u.profile.email,
	name: u.profile.name,
	email: u.profile.email,
	identityProvider: identityProvider(u.profile),
});
