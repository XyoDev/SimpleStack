// @vitest-environment node
import { describe, expect, it } from "vitest";
import { identityProvider } from "./userManager";

describe("identityProvider", () => {
	it.each([
		[
			"Google via Cognito (array claim)",
			{
				identities: [
					{ providerName: "Google", providerType: "Google" },
				],
			},
			"Google",
		],
		[
			"a JSON string claim",
			{ identities: '[{"providerName":"Google"}]' },
			"Google",
		],
		[
			"another federated provider",
			{ identities: [{ providerName: "SignInWithApple" }] },
			"SignInWithApple",
		],
		["a username/password user", { email: "a@b.com" }, "Cognito"],
		["an empty list", { identities: [] }, "Cognito"],
		["an unparsable string", { identities: "not json" }, "Cognito"],
		["a missing provider name", { identities: [{}] }, "Cognito"],
		[
			"a non-string provider name",
			{ identities: [{ providerName: 7 }] },
			"Cognito",
		],
	])("%s", (_, profile, want) => {
		expect(identityProvider(profile)).toBe(want);
	});
});
