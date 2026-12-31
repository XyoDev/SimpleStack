import { createSlice, PayloadAction } from "@reduxjs/toolkit";

export type User = {
	userId: string;
	idToken?: string;
	sessionToken?: string;
	refreshToken?: string;
	username?: string;
	name?: string;
	email?: string;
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
