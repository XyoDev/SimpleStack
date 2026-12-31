import { createTheme } from "@mui/material/styles";

export const theme = createTheme({
	palette: {
		mode: "dark",
		primary: { main: "#4a8ac4" },
		background: { default: "#111", paper: "#161616" },
		divider: "#2a2a2a",
	},
	shape: { borderRadius: 6 },
	typography: { fontFamily: "system-ui, sans-serif" },
	components: {
		// MUI lightens dark Paper by default.
		MuiPaper: { styleOverrides: { root: { backgroundImage: "none" } } },
		MuiButton: {
			defaultProps: { disableElevation: true },
			styleOverrides: { root: { textTransform: "none" } },
		},
	},
});
