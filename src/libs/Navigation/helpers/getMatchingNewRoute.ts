import StringUtils from '@libs/StringUtils';

import oldRoutes from '@navigation/linkingConfig/OldRoutes';

type CompiledRouteEntry = {
    pattern: string;
    replacement: string;
    order: number;
};

type SegmentBucketGroup = {
    segIndex: number;
    buckets: Map<string, CompiledRouteEntry[]>;
};

type RouteIndex = {
    exactMap: Map<string, CompiledRouteEntry>;
    bySegment: SegmentBucketGroup[];
    fallback: CompiledRouteEntry[];
    compiledRegexes: Array<RegExp | undefined>;
};

let routeIndex: RouteIndex | undefined;

/**
 * Converts an OldRoutes pattern string into a RegExp.
 *
 * A trailing `*` (last in the pattern) matches any remaining characters (multi-segment).
 * A non-trailing `*` matches exactly one path segment.
 *
 * Captured groups can be referenced in the replacement via `$1`, `$2`, etc.
 *
 * @private - Internal helper. Do not export or use outside this file.
 */
function patternToRegex(pattern: string): RegExp {
    const parts = pattern.split('*');
    let regexStr = '^';

    for (let i = 0; i < parts.length; i++) {
        regexStr += StringUtils.escapeRegExp(parts.at(i) ?? '');
        if (i < parts.length - 1) {
            const isTrailing = i === parts.length - 2 && pattern.endsWith('*');
            regexStr += isTrailing ? '(.*)' : '([^/]+)';
        }
    }

    regexStr += '(?=[?#]|$)';

    return new RegExp(regexStr);
}

/**
 * Orders candidate entries identically to the linear scan tie-break rule:
 * longest pattern first, then earliest key in `oldRoutes` on equal length.
 */
function compareRouteEntries(a: CompiledRouteEntry, b: CompiledRouteEntry): number {
    return b.pattern.length - a.pattern.length || a.order - b.order;
}

/**
 * Lazily builds a static-segment index over `oldRoutes` without compiling any RegExps upfront.
 * Each pattern's RegExp is compiled on first candidate hit and reused thereafter.
 */
function getRouteIndex(): RouteIndex {
    if (routeIndex) {
        return routeIndex;
    }

    const exactMap = new Map<string, CompiledRouteEntry>();
    const wildcardEntries: Array<{entry: CompiledRouteEntry; segments: string[]}> = [];
    const segmentFrequencies = new Map<string, number>();
    const fallback: CompiledRouteEntry[] = [];

    const patterns = Object.keys(oldRoutes);
    for (let order = 0; order < patterns.length; order++) {
        const pattern = patterns.at(order);
        if (!pattern) {
            continue;
        }
        const replacement = oldRoutes[pattern];
        if (replacement === undefined) {
            continue;
        }

        const entry: CompiledRouteEntry = {pattern, replacement, order};

        if (!pattern.includes('*')) {
            exactMap.set(pattern, entry);
            continue;
        }

        if (!pattern.startsWith('/')) {
            fallback.push(entry);
            continue;
        }

        const segments = pattern.split('/');
        let hasStaticSegment = false;
        for (let i = 1; i < segments.length; i++) {
            const segment = segments.at(i);
            if (segment && !segment.includes('*')) {
                hasStaticSegment = true;
                const key = `${i}:${segment}`;
                segmentFrequencies.set(key, (segmentFrequencies.get(key) ?? 0) + 1);
            }
        }

        if (!hasStaticSegment) {
            fallback.push(entry);
        } else {
            wildcardEntries.push({entry, segments});
        }
    }

    const segmentMaps = new Map<number, Map<string, CompiledRouteEntry[]>>();
    for (const {entry, segments} of wildcardEntries) {
        let chosenIndex = -1;
        let chosenSegment = '';
        let lowestFrequency = Infinity;

        for (let i = 1; i < segments.length; i++) {
            const segment = segments.at(i);
            if (!segment || segment.includes('*')) {
                continue;
            }
            const frequency = segmentFrequencies.get(`${i}:${segment}`) ?? Infinity;
            if (frequency < lowestFrequency || (frequency === lowestFrequency && i > chosenIndex)) {
                lowestFrequency = frequency;
                chosenIndex = i;
                chosenSegment = segment;
            }
        }

        let buckets = segmentMaps.get(chosenIndex);
        if (!buckets) {
            buckets = new Map<string, CompiledRouteEntry[]>();
            segmentMaps.set(chosenIndex, buckets);
        }
        let bucket = buckets.get(chosenSegment);
        if (!bucket) {
            bucket = [];
            buckets.set(chosenSegment, bucket);
        }
        bucket.push(entry);
    }

    const bySegment: SegmentBucketGroup[] = [];
    for (const [segIndex, buckets] of segmentMaps.entries()) {
        for (const bucket of buckets.values()) {
            bucket.sort(compareRouteEntries);
        }
        bySegment.push({segIndex, buckets});
    }
    bySegment.sort((a, b) => a.segIndex - b.segIndex);
    fallback.sort(compareRouteEntries);

    const compiledRegexes: Array<RegExp | undefined> = [];
    routeIndex = {exactMap, bySegment, fallback, compiledRegexes};
    return routeIndex;
}

/**
 * Maps an old route path to its corresponding new route based on the `oldRoutes` map.
 * It finds the best matching pattern (with wildcard `*` support) and replaces the matched
 * part of the path with the new route value.
 *
 * Wildcards:
 * - Trailing `*` matches any remaining path (including `/`).
 * - Non-trailing `*` matches exactly one path segment.
 * - Use `$1`, `$2`, … in the replacement string to reference captured wildcards.
 *
 * @param path - The input URL path to match and transform.
 * @returns The new route path if a match is found, otherwise `undefined`.
 *
 * Related issue: https://github.com/Expensify/App/issues/64968
 */
function getMatchingNewRoute(path: string) {
    // The trailing wildcard (`(.*)`) must not swallow the query string, otherwise a legacy
    // URL carrying `?backTo=…` (or any query) gets mangled — the reportID capture absorbs
    // the query and the redirect's own params land inside it. Match on the path only and
    // re-append the original query, merging it with any query the redirect template adds.
    const [pathOnly = '', query] = path.split('?');
    const {exactMap, bySegment, fallback, compiledRegexes} = getRouteIndex();

    let bestEntry: CompiledRouteEntry | undefined;
    let bestRegex: RegExp | undefined;
    let maxLength = -1;
    let bestOrder = Infinity;

    const considerCandidate = (entry: CompiledRouteEntry): boolean => {
        if (entry.pattern.length < maxLength || (entry.pattern.length === maxLength && entry.order >= bestOrder)) {
            return false;
        }
        let regex = compiledRegexes.at(entry.order);
        if (!regex) {
            regex = patternToRegex(entry.pattern);
            compiledRegexes[entry.order] = regex;
        }
        if (regex.test(pathOnly)) {
            bestEntry = entry;
            bestRegex = regex;
            maxLength = entry.pattern.length;
            bestOrder = entry.order;
        }
        return true;
    };

    const considerBucket = (bucket: CompiledRouteEntry[] | undefined) => {
        if (!bucket) {
            return;
        }
        for (const entry of bucket) {
            if (!considerCandidate(entry)) {
                break;
            }
        }
    };

    const hashIndex = pathOnly.indexOf('#');
    const exactLookupPath = hashIndex === -1 ? pathOnly : pathOnly.slice(0, hashIndex);
    const exactEntry = exactMap.get(exactLookupPath);
    if (exactEntry) {
        considerCandidate(exactEntry);
    }

    if (pathOnly.startsWith('/')) {
        const pathSegments = pathOnly.split('/');
        for (const group of bySegment) {
            if (group.segIndex >= pathSegments.length) {
                break;
            }
            const segment = pathSegments.at(group.segIndex);
            if (!segment) {
                continue;
            }
            considerBucket(group.buckets.get(segment));
            const segmentHashIndex = segment.indexOf('#');
            if (segmentHashIndex !== -1) {
                considerBucket(group.buckets.get(segment.slice(0, segmentHashIndex)));
            }
        }
    }

    considerBucket(fallback);

    if (!bestEntry || !bestRegex) {
        return undefined;
    }

    const replaced = pathOnly.replace(bestRegex, bestEntry.replacement);
    if (!query) {
        return replaced;
    }
    return replaced.includes('?') ? `${replaced}&${query}` : `${replaced}?${query}`;
}

export default getMatchingNewRoute;
