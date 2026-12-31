// For Node TypeScript, such as a CDK app. To extend:
// export default [...node, { rules: { ... } }];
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
	// Last: turns off rules that disagree with Prettier.
	prettier,
]);
