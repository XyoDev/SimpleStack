/**
 * Paths other hosts are served without the canonical-host redirect: a list
 * (each served as itself) or a map from the requested path to the path served.
 */
export type RedirectExempt = string[] | Record<string, string>;

/** site-request.js with CANONICAL_HOST set ('' disables the redirect). */
export function siteRequestCode(
	canonicalHost?: string,
	redirectExempt?: RedirectExempt,
): string;
/** The handler from siteRequestCode, run in a fresh context (tests). */
export function siteRequestHandler(
	canonicalHost?: string,
	redirectExempt?: RedirectExempt,
): (event: unknown) => unknown;
