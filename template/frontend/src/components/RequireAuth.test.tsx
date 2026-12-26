import { render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { makeStore } from "../redux/store";
import { RequireAuth } from "./RequireAuth";

const renderAt = (userId: string) => {
	const router = createMemoryRouter(
		[
			{ path: "/login", element: <p>login page</p> },
			{
				element: <RequireAuth />,
				children: [{ path: "/home", element: <p>home page</p> }],
			},
		],
		{ initialEntries: ["/home"] },
	);
	render(
		<Provider store={makeStore({ currentUser: { userId } })}>
			<RouterProvider router={router} />
		</Provider>,
	);
};

describe("RequireAuth", () => {
	it("redirects anonymous users to /login", () => {
		renderAt("");
		expect(screen.getByText("login page")).toBeTruthy();
	});

	it("renders the protected route for signed-in users", () => {
		renderAt("a@b.com");
		expect(screen.getByText("home page")).toBeTruthy();
	});
});
