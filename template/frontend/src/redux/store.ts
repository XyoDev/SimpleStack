import { combineReducers, configureStore } from "@reduxjs/toolkit";
import { TypedUseSelectorHook, useDispatch, useSelector } from "react-redux";
import currentUser from "./userSlice";
import { api } from "../services/api";

export const rootReducer = combineReducers({
	currentUser,
	[api.reducerPath]: api.reducer,
});

export const makeStore = (
	preloadedState?: Partial<ReturnType<typeof rootReducer>>,
) =>
	configureStore({
		reducer: rootReducer,
		preloadedState,
		middleware: (getDefault) => getDefault().concat(api.middleware),
	});

const store = makeStore();

export type RootState = ReturnType<typeof rootReducer>;
export type AppDispatch = typeof store.dispatch;
export const useAppDispatch = () => useDispatch<AppDispatch>();
export const useAppSelector: TypedUseSelectorHook<RootState> = useSelector;
export default store;
