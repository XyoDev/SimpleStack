import {
	Button,
	Card,
	CardContent,
	CssBaseline,
	Stack,
	ThemeProvider,
	Typography,
} from "@mui/material";
import { signOut } from "../auth/userManager";
import { useHealthQuery, useMeQuery } from "../services/api";
import { theme } from "../theme";

/** The signed-in home page: who you are, and which build is running. */
export const Home = () => {
	const me = useMeQuery();
	const health = useHealthQuery();

	return (
		<ThemeProvider theme={theme}>
			<CssBaseline />
			<Stack spacing={2} sx={{ p: 3, width: "100%", maxWidth: 640 }}>
				<Typography variant="h4" component="h1">
					Home
				</Typography>
				<Card>
					<CardContent>
						{me.data ? (
							<Typography>
								Signed in as {me.data.email}
								{me.data.firstName && ` (${me.data.firstName})`}
							</Typography>
						) : (
							<Typography color="text.secondary">
								{me.isError
									? "Could not load your account."
									: "Loading…"}
							</Typography>
						)}
					</CardContent>
				</Card>
				{health.data && (
					<Typography variant="body2" color="text.secondary">
						API {health.data.version} ({health.data.runtime})
					</Typography>
				)}
				<Button
					variant="outlined"
					onClick={() => signOut()}
					sx={{ alignSelf: "flex-start" }}
				>
					Sign out
				</Button>
			</Stack>
		</ThemeProvider>
	);
};
