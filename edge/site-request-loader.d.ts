/** A list, or a map from the requested path to the path served. */
export type RedirectExempt = string[] | Record<string, string>;

/** '' disables the redirect. */
export function siteRequestCode(
	canonicalHost?: string,
	redirectExempt?: RedirectExempt,
): string;
export function siteRequestHandler(
	canonicalHost?: string,
	redirectExempt?: RedirectExempt,
): (event: unknown) => unknown;
