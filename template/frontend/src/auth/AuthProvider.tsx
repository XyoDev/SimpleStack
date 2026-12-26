import { ReactNode, useEffect, useState } from "react";
import type { User as OidcUser } from "oidc-client-ts";
import { useAppDispatch } from "../redux/store";
import { resetUser, setUser } from "../redux/userSlice";
import { api } from "../services/api";
import { toAppUser, userManager } from "./userManager";

/**
 * Cognito sign-in:
 *  - returning from the hosted UI (?code=...) -> exchange code, then POST /signup
 *    (upsert, so first-time Google/Cognito users get created)
 *  - existing session on load -> refresh if expired, then POST /login
 */
export const AuthProvider = ({ children }: { children: ReactNode }) => {
	const dispatch = useAppDispatch();
	const [ready, setReady] = useState(false);

	useEffect(() => {
		const onUnloaded = () => {
			dispatch(resetUser());
		};
		userManager().events.addUserUnloaded(onUnloaded);

		const signedIn = (u: OidcUser, isNewSession: boolean) => {
			const appUser = toAppUser(u);
			dispatch(setUser(appUser));
			const token = u.id_token ?? u.access_token;
			if (isNewSession) {
				dispatch(
					api.endpoints.signup.initiate({
						token,
						authProvider: "cognito",
					}),
				);
			} else {
				dispatch(
					api.endpoints.login.initiate({
						token,
						authProvider: "cognito",
					}),
				);
			}
		};

		const init = async () => {
			try {
				const params = new URLSearchParams(window.location.search);
				if (params.has("code") && params.has("state")) {
					const u = await userManager().signinRedirectCallback();
					window.history.replaceState(
						{},
						document.title,
						window.location.pathname,
					);
					signedIn(u, true);
					return;
				}
				let u = await userManager().getUser();
				if (u?.expired) u = await userManager().signinSilent();
				if (u) signedIn(u, false);
			} catch (e) {
				console.error("Auth init failed:", e);
				dispatch(resetUser());
			} finally {
				setReady(true);
			}
		};
		init();

		return () => userManager().events.removeUserUnloaded(onUnloaded);
	}, [dispatch]);

	return ready ? <>{children}</> : null;
};
