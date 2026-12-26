// Lints SimpleStack itself with its own Node preset, plus the edge functions
// (CommonJS for Lambda@Edge, a bare script for the CloudFront Function).
// template/ has its own configs, run by its own lint scripts.
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import node from "./eslint/node.mjs";

export default defineConfig([
	globalIgnores(["template", "go"]),
	...node,
	{
		files: ["edge/**/*.js"],
		extends: [js.configs.recommended],
		languageOptions: {
			sourceType: "commonjs",
			ecmaVersion: 2022,
			globals: globals.node,
		},
	},
	{
		// A CloudFront Function is a bare script: CloudFront calls the top-level
		// `handler`, so nothing in the file uses it.
		files: ["edge/site-request.js"],
		languageOptions: { sourceType: "script" },
		rules: {
			"no-unused-vars": ["error", { varsIgnorePattern: "^handler$" }],
		},
	},
	{
		files: ["vite/**/*.mjs", "bin/**/*.mjs", "scripts/**/*.mjs"],
		languageOptions: { globals: globals.node },
	},
]);
