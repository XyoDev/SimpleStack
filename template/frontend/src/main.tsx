import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import {
	createBrowserRouter,
	Navigate,
	RouterProvider,
} from "react-router-dom";
import { AuthProvider } from "./auth/AuthProvider";
import { loadConfig } from "./config";
import { HOME_ROUTE, LOGIN_ROUTE, RequireAuth } from "./components/RequireAuth";
import { Login } from "./pages/Login";
import store from "./redux/store";
import "./index.css";

// Signed-in pages are code-split, so the landing page loads without MUI.
const router = createBrowserRouter([
	{ path: "/", element: <Navigate to={HOME_ROUTE} replace /> },
	{ path: LOGIN_ROUTE, element: <Login /> },
	{
		element: <RequireAuth />,
		children: [
			{
				path: HOME_ROUTE,
				lazy: () =>
					import("./pages/Home").then((m) => ({
						Component: m.Home,
					})),
			},
		],
	},
	{ path: "*", element: <Navigate to="/" replace /> },
]);

const root = createRoot(document.getElementById("root")!);

loadConfig()
	.then(() =>
		root.render(
			<StrictMode>
				<Provider store={store}>
					<AuthProvider>
						<RouterProvider router={router} />
					</AuthProvider>
				</Provider>
			</StrictMode>,
		),
	)
	.catch((e) => {
		console.error(e);
		root.render(<p className="error">Failed to load app configuration.</p>);
	});
