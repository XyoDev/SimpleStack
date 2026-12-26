import {
	BaseQueryFn,
	createApi,
	FetchArgs,
	fetchBaseQuery,
	FetchBaseQueryError,
} from "@reduxjs/toolkit/query/react";
import { toAppUser, userManager } from "../auth/userManager";
import { appConfig } from "../config";
import { setUser } from "../redux/userSlice";

export type AuthProvider = "cognito" | "google";

export type ApiUser = {
	userId: string;
	email: string;
	firstName: string;
	lastName: string;
	isNew?: boolean;
	authProvider?: AuthProvider;
};

export type Health = {
	status: string;
	version: string;
	buildTime: string;
	runtime: string;
};

// Created on first request: the base URL comes from runtime config.
let rawBaseQuery: ReturnType<typeof fetchBaseQuery> | undefined;
const baseQuery = () =>
	(rawBaseQuery ??= fetchBaseQuery({
		baseUrl: appConfig().apiBaseUrl,
		prepareHeaders: (headers, { getState }) => {
			const idToken = (
				getState() as { currentUser?: { idToken?: string } }
			).currentUser?.idToken;
			if (idToken) headers.set("Authorization", `Bearer ${idToken}`);
			return headers;
		},
	}));

// On 401 (from Lambda@Edge or the Go middleware), refresh the Cognito session
// once and retry.
const authenticatedBaseQuery: BaseQueryFn<
	string | FetchArgs,
	unknown,
	FetchBaseQueryError
> = async (args, api, extraOptions) => {
	let result = await baseQuery()(args, api, extraOptions);
	if (result.error?.status === 401) {
		try {
			const refreshed = await userManager().signinSilent();
			if (refreshed?.id_token) {
				api.dispatch(setUser(toAppUser(refreshed)));
				result = await baseQuery()(args, api, extraOptions);
			}
		} catch (e) {
			console.error("Token refresh failed:", e);
		}
	}
	return result;
};

export const api = createApi({
	reducerPath: "api",
	baseQuery: authenticatedBaseQuery,
	tagTypes: ["Me"],
	endpoints: (build) => ({
		health: build.query<Health, void>({ query: () => "/health" }),
		me: build.query<ApiUser, void>({
			query: () => "/me",
			providesTags: ["Me"],
		}),
		signup: build.mutation<
			ApiUser,
			// No userId: the backend takes it from the verified token.
			{ token: string; authProvider: AuthProvider }
		>({
			query: (body) => ({ url: "/signup", method: "POST", body }),
			invalidatesTags: ["Me"],
		}),
		login: build.mutation<
			ApiUser,
			{ token: string; authProvider: AuthProvider }
		>({
			query: (body) => ({ url: "/login", method: "POST", body }),
		}),
	}),
});

export const {
	useHealthQuery,
	useMeQuery,
	useSignupMutation,
	useLoginMutation,
} = api;
