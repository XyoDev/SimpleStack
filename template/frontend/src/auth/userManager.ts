import {
	UserManager,
	WebStorageStateStore,
	User as OidcUser,
} from "oidc-client-ts";
import { appConfig, appHost } from "../config";
import type { User } from "../redux/userSlice";

let manager: UserManager | undefined;

/** Scopes must be allowed on the app client (SimpleStack's BaseStack). */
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

/** prompt=login: ask again even if Cognito still has a session. */
export const signIn = () => userManager().signinRedirect({ prompt: "login" });

/** Shows Google's account chooser. Google doesn't accept prompt=login. */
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
 * From the ID token's "identities" claim: an array or a JSON string, absent for
 * password users.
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
