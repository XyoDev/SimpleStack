/**
 * site-request.js with CANONICAL_HOST set ('' disables the redirect) and the
 * paths served on every host without a redirect.
 */
export function siteRequestCode(
	canonicalHost?: string,
	redirectExempt?: string[],
): string;
/** The handler from siteRequestCode, run in a fresh context (tests). */
export function siteRequestHandler(
	canonicalHost?: string,
	redirectExempt?: string[],
): (event: unknown) => unknown;
