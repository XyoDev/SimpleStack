// ESLint flat config for Node TypeScript, such as a CDK app.
//
//   // infra/eslint.config.mjs
//   import node from "simplestack/eslint/node";
//   export default node;
//
// Extend it by spreading: `export default [...node, { rules: { ... } }]`.
// The plugins are peer dependencies: install them in the package.
import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import prettier from "eslint-config-prettier/flat";
import globals from "globals";
import tseslint from "typescript-eslint";

export default defineConfig([
	globalIgnores(["cdk.out", "node_modules", "dist", "coverage"]),
	{
		files: ["**/*.{ts,mts,cts}"],
		extends: [js.configs.recommended, tseslint.configs.recommended],
		languageOptions: { globals: globals.node },
		rules: {
			"@typescript-eslint/no-unused-vars": [
				"error",
				{ argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
			],
		},
	},
	{
		files: ["**/*.mjs"],
		extends: [js.configs.recommended],
		languageOptions: { globals: globals.node },
	},
	// Formatting is Prettier's job: turn off rules that would disagree with it.
	prettier,
]);
