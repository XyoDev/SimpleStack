import { Navigate, Outlet } from "react-router-dom";
import { useAppSelector } from "../redux/store";

export const LOGIN_ROUTE = "/login";
export const HOME_ROUTE = "/home";

export const RequireAuth = () => {
	const userId = useAppSelector((s) => s.currentUser.userId);
	return userId ? <Outlet /> : <Navigate to={LOGIN_ROUTE} replace />;
};
