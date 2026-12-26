/**
 * The signed-out landing page: what the app is, and sign-in. Signed-in users
 * go straight to the home page.
 */
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { googleEnabled, signIn, signInWithGoogle } from "../auth/userManager";
import { HOME_ROUTE } from "../components/RequireAuth";
import { useAppSelector } from "../redux/store";

export const Login = () => {
	const navigate = useNavigate();
	const userId = useAppSelector((s) => s.currentUser.userId);

	useEffect(() => {
		if (userId) navigate(HOME_ROUTE, { replace: true });
	}, [userId, navigate]);

	return (
		<main className="landing">
			<h1>SimpleApp</h1>
			<p>A Go + TypeScript app on SimpleStack.</p>
			<div className="landing__actions">
				<button className="primary" onClick={() => signIn()}>
					Sign in / Sign up
				</button>
				{googleEnabled() && (
					<button onClick={() => signInWithGoogle()}>
						Continue with Google
					</button>
				)}
			</div>
		</main>
	);
};
