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
		// CloudFront calls the top-level `handler`; nothing in the file uses
		// it.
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
