/** A URL pattern, or a URL pattern plus text the tab title must contain (e.g. a Gmail account). */
export type RulePattern = string | { url: string; title: string };
export type Rules = { project: string; patterns: RulePattern[] }[];

export interface RuleMatch {
	project: string;
	host: string;
	/** The pattern as the user wrote it; a title rule reads `url + title`. */
	rule: string;
}

export function parseRules(json: string): Rules {
	let data: unknown;
	try {
		data = JSON.parse(json);
	} catch (error) {
		throw new Error(`Rules are not valid JSON: ${(error as Error).message}`);
	}
	if (typeof data !== 'object' || data === null || Array.isArray(data)) {
		throw new Error('Rules must be a JSON object: { "project": ["pattern", ...] }');
	}
	return Object.entries(data).map(([project, patterns]) => {
		if (!Array.isArray(patterns) || patterns.some((p) => !isRulePattern(p))) {
			throw new Error(
				`Rules for "${project}" must be a list of patterns: "url" or { "url": "...", "title": "..." }`
			);
		}
		return { project, patterns };
	});
}

function isRulePattern(value: unknown): value is RulePattern {
	if (typeof value === 'string') {
		return true;
	}
	const { url, title } = (value ?? {}) as Record<string, unknown>;
	return typeof url === 'string' && typeof title === 'string' && title !== '';
}

export function matchUrl(url: string | undefined, rules: Rules, title = ''): RuleMatch | undefined {
	if (!url || !URL.canParse(url)) {
		return undefined;
	}
	const parsed = new URL(url);
	if (!['http:', 'https:', 'file:'].includes(parsed.protocol)) {
		return undefined;
	}
	const isFile = parsed.protocol === 'file:';
	const host = parsed.hostname.toLowerCase();
	const lowerTitle = title.toLowerCase();
	for (const { project, patterns } of rules) {
		for (const pattern of patterns) {
			if (typeof pattern === 'string') {
				if (isPatternMatch(pattern, parsed, host)) {
					// A local file has no host, so its directory rule stands in for one.
					return { project, host: isFile ? pattern : host, rule: pattern };
				}
			} else if (
				lowerTitle.includes(pattern.title.toLowerCase()) &&
				isPatternMatch(pattern.url, parsed, host)
			) {
				return {
					project,
					host: isFile ? pattern.url : host,
					rule: `${pattern.url} + ${pattern.title}`,
				};
			}
		}
	}
	return undefined;
}

function isPatternMatch(pattern: string, url: URL, host: string): boolean {
	const isFilePattern = /^\s*file:\/\//i.test(pattern);
	if (isFilePattern !== (url.protocol === 'file:')) {
		return false;
	}
	if (isFilePattern) {
		if (!URL.canParse(pattern.trim())) {
			return false;
		}
		// Parsing the rule percent-encodes it the way the browser encodes the tab URL.
		const directory = new URL(pattern.trim()).pathname.toLowerCase().replace(/\/+$/, '');
		const path = url.pathname.toLowerCase();
		return path === directory || path.startsWith(`${directory}/`);
	}
	const normalized = pattern
		.trim()
		.toLowerCase()
		.replace(/^[a-z]+:\/\//, '')
		.replace(/\/+$/, '');
	const slash = normalized.indexOf('/');
	const hostPart = slash === -1 ? normalized : normalized.slice(0, slash);
	const pathPart = slash === -1 ? '' : normalized.slice(slash);
	const [patternHost, patternPort] = hostPart.split(':', 2);
	if (patternPort !== undefined && patternPort !== url.port) {
		return false;
	}
	if (!isLabelsMatch(patternHost.split('.'), host.split('.'))) {
		return false;
	}
	if (pathPart.includes('*')) {
		// Single-page apps often keep the account or project ID in the query or hash.
		const target = `${url.pathname}${url.search}${url.hash}`.toLowerCase();
		return new RegExp(`^${wildcardSource(pathPart, '.*')}(?:[/?#]|$)`).test(target);
	}
	const path = url.pathname.toLowerCase();
	return pathPart === '' || path === pathPart || path.startsWith(`${pathPart}/`);
}

// A label that is exactly `*` matches zero or more host labels.
function isLabelsMatch(pattern: string[], host: string[]): boolean {
	const [first, ...rest] = pattern;
	if (first === undefined) {
		return host.length === 0;
	}
	return first === '*'
		? isLabelsMatch(rest, host) || (host.length > 0 && isLabelsMatch(pattern, host.slice(1)))
		: host.length > 0 && isLabelMatch(first, host[0]) && isLabelsMatch(rest, host.slice(1));
}

// A `*` inside a label matches any characters within that one label.
function isLabelMatch(pattern: string, label: string): boolean {
	return new RegExp(`^${wildcardSource(pattern, '[^.]*')}$`).test(label);
}

/** Regex source for a pattern whose `*` stands for `wildcard` and whose other text is literal. */
function wildcardSource(pattern: string, wildcard: string): string {
	return pattern
		.split('*')
		.map((part) => part.replaceAll(/[.+?^${}()|[\]\\-]/g, String.raw`\$&`))
		.join(wildcard);
}
