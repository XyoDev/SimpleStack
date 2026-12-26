// ESLint flat config for a Vite + React + TypeScript frontend.
//
//   // frontend/eslint.config.js
//   import react from "simplestack/eslint/react";
//   export default react;
//
// Extend it by spreading: `export default [...react, { rules: { ... } }]`.
// The plugins are peer dependencies: install them in the frontend package.
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import prettier from "eslint-config-prettier/flat";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig([
	globalIgnores(["dist", "coverage"]),
	{
		files: ["**/*.{ts,tsx}"],
		extends: [
			js.configs.recommended,
			tseslint.configs.recommended,
			reactHooks.configs.flat["recommended-latest"],
			reactRefresh.configs.vite,
		],
		languageOptions: { globals: globals.browser },
		rules: {
			// `_`-prefixed names are deliberately unused (placeholders in tests, destructuring).
			"@typescript-eslint/no-unused-vars": [
				"error",
				{ argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
			],
			// Exporting helpers next to a component only costs hot reload for that
			// file (a full reload instead); it doesn't affect the build.
			"react-refresh/only-export-components": [
				"warn",
				{ allowConstantExport: true },
			],
		},
	},
	{
		// vite.config.ts runs in Node.
		files: ["vite.config.ts"],
		languageOptions: { globals: globals.node },
	},
	// Formatting is Prettier's job (`prettier --check` in the lint script):
	// turn off any ESLint rules that would disagree with it.
	prettier,
]);
