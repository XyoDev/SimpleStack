import { createSlice, PayloadAction } from "@reduxjs/toolkit";

// The signed-in user, from the Cognito ID token.
export type User = {
	userId: string;
	idToken?: string;
	sessionToken?: string;
	refreshToken?: string;
	username?: string;
	name?: string;
	email?: string;
	/** Who signed the user in: "Google" for Google via Cognito, else "Cognito". */
	identityProvider?: string;
};

export const initUserState: User = { userId: "" };

const userSlice = createSlice({
	name: "currentUser",
	initialState: initUserState,
	reducers: {
		setUser: (_state, action: PayloadAction<User>) => action.payload,
		resetUser: () => initUserState,
	},
});

export const { setUser, resetUser } = userSlice.actions;
export default userSlice.reducer;
