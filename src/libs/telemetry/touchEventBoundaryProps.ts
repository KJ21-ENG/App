import CONST from '@src/CONST';

import type {TouchEventBoundary} from '@sentry/react-native';
import type {ComponentProps} from 'react';

type TouchEventBoundaryProps = ComponentProps<typeof TouchEventBoundary>;

/** Returns all label strings from the nested `CONST.SENTRY_LABEL` object. */
function collectSentryLabels(value: unknown): string[] {
    if (typeof value === 'string') {
        return [value];
    }
    if (typeof value !== 'object' || value === null) {
        return [];
    }
    return Object.values(value).flatMap(collectSentryLabels);
}

/**
 * Lazily builds a Set of all known `CONST.SENTRY_LABEL` values on first touch instead of walking the
 * 4,233-line label map and compiling an ~80 KB RegExp during cold-start module evaluation.
 * Subclasses RegExp and overrides both `test` and `[Symbol.match]` for Sentry TouchEventBoundary compatibility.
 */
class LazyUnknownSentryLabelMatcher extends RegExp {
    private knownLabels: Set<string> | undefined;

    public constructor() {
        super('(?!)');
    }

    private isUnknown(value: string): boolean {
        if (!this.knownLabels) {
            this.knownLabels = new Set(collectSentryLabels(CONST.SENTRY_LABEL));
        }
        return !this.knownLabels.has(value);
    }

    public override test(str: string): boolean {
        return this.isUnknown(str);
    }

    public override [Symbol.match](str: string): RegExpMatchArray | null {
        if (!this.isUnknown(str)) {
            return null;
        }
        const match = [str] as RegExpMatchArray;
        match.index = 0;
        match.input = str;
        return match;
    }
}

/** Matches any string that is not a label from `CONST.SENTRY_LABEL`. */
const UNKNOWN_LABEL = new LazyUnknownSentryLabelMatcher();

/**
 * Matches any string that does not have the shape of a label: two or three PascalCase parts joined by hyphens, which
 * `tests/unit/SentryLabelSchemaTest.ts` requires of every label. Sentry stops at the first `ignoreNames` entry that
 * matches, so component names, accessibility labels and test IDs are skipped here at once. Only strings shaped like a
 * label reach `UNKNOWN_LABEL`.
 */
const NON_LABEL_SHAPE = /^(?![A-Z][A-Za-z0-9]*(?:-[A-Z][A-Za-z0-9]*){1,2}$)/;

/**
 * Sentry on mobile names each tap after a label found on the tapped element or its parents. By default it uses
 * accessibility labels, test IDs or text, which can contain user data like names, emails and amounts.
 * This config makes it use only labels from `CONST.SENTRY_LABEL`, same as on web.
 */
const touchEventBoundaryProps: TouchEventBoundaryProps = {
    // Use our `sentryLabel` prop as the label.
    labelName: 'sentryLabel',
    // Don't use text as the label.
    extractTextFromChildren: false,
    // Skip elements whose label is not a known label and keep looking at their parents.
    // If no parent has a valid label, the tap is not reported.
    ignoreNames: [NON_LABEL_SHAPE, UNKNOWN_LABEL],
};

export default touchEventBoundaryProps;
