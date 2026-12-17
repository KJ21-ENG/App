import extractModuleDefaultExport from '@libs/extractModuleDefaultExport';
import {isRecord} from '@libs/ObjectUtils';
import {endSpan, endSpanWithAttributes, getSpan, startSpan} from '@libs/telemetry/activeSpans';

import CONST from '@src/CONST';
import {LOCALES} from '@src/CONST/LOCALES';
import type {Locale} from '@src/CONST/LOCALES';
import ONYXKEYS from '@src/ONYXKEYS';
import type DynamicModule from '@src/types/utils/DynamicModule';
import retryDynamicImport from '@src/utils/retryDynamicImport';

import type {Locale as DateUtilsLocale} from 'date-fns';

import * as Sentry from '@sentry/react-native';
import {setDefaultOptions} from 'date-fns';
import Onyx from 'react-native-onyx';

import type de from './de';
import type el from './el';
import type en from './en';
import type es from './es';
import type fr from './fr';
import type it from './it';
import type ja from './ja';
import type nl from './nl';
import type pl from './pl';
import type ptBR from './pt-BR';
import type {FlatTranslationsObject, TranslationPaths} from './types';
import type zhHans from './zh-hans';

import {shouldPolyfillNumberFormat, shouldPolyfillListFormat, shouldPolyfillPluralRules} from './shouldPolyfill';

const MISSING_TRANSLATION = Symbol('MISSING_TRANSLATION');

function resolveNestedTranslation(raw: Record<string, unknown>, path: string): unknown {
    const segments = path.split('.');
    let current: unknown = raw;
    for (const segment of segments) {
        if (!isRecord(current) || !Object.hasOwn(current, segment)) {
            return MISSING_TRANSLATION;
        }
        current = current[segment];
    }
    if (isRecord(current)) {
        return Object.keys(current).length === 0 ? '' : MISSING_TRANSLATION;
    }
    return current;
}

// This function was added here to avoid circular dependencies
function setAreTranslationsLoading(areTranslationsLoading: boolean) {
    // eslint-disable-next-line rulesdir/prefer-actions-set-data
    Onyx.set(ONYXKEYS.RAM_ONLY_ARE_TRANSLATIONS_LOADING, areTranslationsLoading);
}

// Scopes the dynamic-import retry state per locale
const LOCALE_RETRY_KEY_PREFIX = 'locale:';

class IntlStore {
    private static currentLocale: Locale | undefined = undefined;

    /**
     * Raw nested translation objects per locale (resolved lazily per dotted key on first access
     * instead of eagerly walking and cloning all 10,000+ keys with flattenObject on cold start).
     */
    private static rawCache = new Map<Locale, Record<string, unknown>>();

    /**
     * Lazy per-key cache for resolved translations.
     */
    private static cache = new Map<Locale, Map<string, unknown>>();

    private static setRawTranslations(locale: Locale, raw: Record<string, unknown>) {
        this.rawCache.set(locale, raw);
        this.cache.set(locale, new Map());
    }

    /**
     * Cache for localized date-fns
     * @private
     */
    private static dateUtilsCache = new Map<Locale, DateUtilsLocale>();

    /**
     * Set of loaders for each locale.
     * Note that this can't be trivially DRYed up because dynamic imports must use string literals in metro: https://github.com/facebook/metro/issues/52
     * @formatjs locale data is keyed by the base CLDR tag, so pt covers pt-BR and zh covers zh-hans.
     */
    private static loaders: Record<Locale, () => Promise<unknown[]>> = {
        [LOCALES.DE]: () =>
            this.cache.has(LOCALES.DE)
                ? Promise.all([Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve()])
                : Promise.all([
                      import('./de').then((module: DynamicModule<typeof de>) => {
                          this.setRawTranslations(LOCALES.DE, extractModuleDefaultExport(module) as unknown as Record<string, unknown>);
                      }),
                      import('date-fns/locale/de').then((module) => {
                          this.dateUtilsCache.set(LOCALES.DE, module.de);
                      }),
                      shouldPolyfillNumberFormat(LOCALES.DE) ? import('@formatjs/intl-numberformat/locale-data/de') : Promise.resolve(),
                      shouldPolyfillListFormat(LOCALES.DE) ? import('@formatjs/intl-listformat/locale-data/de') : Promise.resolve(),
                      shouldPolyfillPluralRules(LOCALES.DE) ? import('@formatjs/intl-pluralrules/locale-data/de') : Promise.resolve(),
                  ]),
        [LOCALES.EL]: () =>
            this.cache.has(LOCALES.EL)
                ? Promise.all([Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve()])
                : Promise.all([
                      import('./el').then((module: DynamicModule<typeof el>) => {
                          this.setRawTranslations(LOCALES.EL, extractModuleDefaultExport(module) as unknown as Record<string, unknown>);
                      }),
                      import('date-fns/locale/el').then((module) => {
                          this.dateUtilsCache.set(LOCALES.EL, module.el);
                      }),
                      shouldPolyfillNumberFormat(LOCALES.EL) ? import('@formatjs/intl-numberformat/locale-data/el') : Promise.resolve(),
                      shouldPolyfillListFormat(LOCALES.EL) ? import('@formatjs/intl-listformat/locale-data/el') : Promise.resolve(),
                      shouldPolyfillPluralRules(LOCALES.EL) ? import('@formatjs/intl-pluralrules/locale-data/el') : Promise.resolve(),
                  ]),
        [LOCALES.EN]: () =>
            this.cache.has(LOCALES.EN)
                ? Promise.all([Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve()])
                : Promise.all([
                      import('./en').then((module: DynamicModule<typeof en>) => {
                          this.setRawTranslations(LOCALES.EN, extractModuleDefaultExport(module) as unknown as Record<string, unknown>);
                      }),
                      import('date-fns/locale/en-US').then((module) => {
                          this.dateUtilsCache.set(LOCALES.EN, module.enUS);
                      }),
                      shouldPolyfillNumberFormat(LOCALES.EN) ? import('@formatjs/intl-numberformat/locale-data/en') : Promise.resolve(),
                      shouldPolyfillListFormat(LOCALES.EN) ? import('@formatjs/intl-listformat/locale-data/en') : Promise.resolve(),
                      shouldPolyfillPluralRules(LOCALES.EN) ? import('@formatjs/intl-pluralrules/locale-data/en') : Promise.resolve(),
                  ]),
        [LOCALES.ES]: () =>
            this.cache.has(LOCALES.ES)
                ? Promise.all([Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve()])
                : Promise.all([
                      import('./es').then((module: DynamicModule<typeof es>) => {
                          this.setRawTranslations(LOCALES.ES, extractModuleDefaultExport(module) as unknown as Record<string, unknown>);
                      }),
                      import('date-fns/locale/es').then((module) => {
                          this.dateUtilsCache.set(LOCALES.ES, module.es);
                      }),
                      shouldPolyfillNumberFormat(LOCALES.ES) ? import('@formatjs/intl-numberformat/locale-data/es') : Promise.resolve(),
                      shouldPolyfillListFormat(LOCALES.ES) ? import('@formatjs/intl-listformat/locale-data/es') : Promise.resolve(),
                      shouldPolyfillPluralRules(LOCALES.ES) ? import('@formatjs/intl-pluralrules/locale-data/es') : Promise.resolve(),
                  ]),
        [LOCALES.FR]: () =>
            this.cache.has(LOCALES.FR)
                ? Promise.all([Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve()])
                : Promise.all([
                      import('./fr').then((module: DynamicModule<typeof fr>) => {
                          this.setRawTranslations(LOCALES.FR, extractModuleDefaultExport(module) as unknown as Record<string, unknown>);
                      }),
                      import('date-fns/locale/fr').then((module) => {
                          this.dateUtilsCache.set(LOCALES.FR, module.fr);
                      }),
                      shouldPolyfillNumberFormat(LOCALES.FR) ? import('@formatjs/intl-numberformat/locale-data/fr') : Promise.resolve(),
                      shouldPolyfillListFormat(LOCALES.FR) ? import('@formatjs/intl-listformat/locale-data/fr') : Promise.resolve(),
                      shouldPolyfillPluralRules(LOCALES.FR) ? import('@formatjs/intl-pluralrules/locale-data/fr') : Promise.resolve(),
                  ]),
        [LOCALES.IT]: () =>
            this.cache.has(LOCALES.IT)
                ? Promise.all([Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve()])
                : Promise.all([
                      import('./it').then((module: DynamicModule<typeof it>) => {
                          this.setRawTranslations(LOCALES.IT, extractModuleDefaultExport(module) as unknown as Record<string, unknown>);
                      }),
                      import('date-fns/locale/it').then((module) => {
                          this.dateUtilsCache.set(LOCALES.IT, module.it);
                      }),
                      shouldPolyfillNumberFormat(LOCALES.IT) ? import('@formatjs/intl-numberformat/locale-data/it') : Promise.resolve(),
                      shouldPolyfillListFormat(LOCALES.IT) ? import('@formatjs/intl-listformat/locale-data/it') : Promise.resolve(),
                      shouldPolyfillPluralRules(LOCALES.IT) ? import('@formatjs/intl-pluralrules/locale-data/it') : Promise.resolve(),
                  ]),
        [LOCALES.JA]: () =>
            this.cache.has(LOCALES.JA)
                ? Promise.all([Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve()])
                : Promise.all([
                      import('./ja').then((module: DynamicModule<typeof ja>) => {
                          this.setRawTranslations(LOCALES.JA, extractModuleDefaultExport(module) as unknown as Record<string, unknown>);
                      }),
                      import('date-fns/locale/ja').then((module) => {
                          this.dateUtilsCache.set(LOCALES.JA, module.ja);
                      }),
                      shouldPolyfillNumberFormat(LOCALES.JA) ? import('@formatjs/intl-numberformat/locale-data/ja') : Promise.resolve(),
                      shouldPolyfillListFormat(LOCALES.JA) ? import('@formatjs/intl-listformat/locale-data/ja') : Promise.resolve(),
                      shouldPolyfillPluralRules(LOCALES.JA) ? import('@formatjs/intl-pluralrules/locale-data/ja') : Promise.resolve(),
                  ]),
        [LOCALES.NL]: () =>
            this.cache.has(LOCALES.NL)
                ? Promise.all([Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve()])
                : Promise.all([
                      import('./nl').then((module: DynamicModule<typeof nl>) => {
                          this.setRawTranslations(LOCALES.NL, extractModuleDefaultExport(module) as unknown as Record<string, unknown>);
                      }),
                      import('date-fns/locale/nl').then((module) => {
                          this.dateUtilsCache.set(LOCALES.NL, module.nl);
                      }),
                      shouldPolyfillNumberFormat(LOCALES.NL) ? import('@formatjs/intl-numberformat/locale-data/nl') : Promise.resolve(),
                      shouldPolyfillListFormat(LOCALES.NL) ? import('@formatjs/intl-listformat/locale-data/nl') : Promise.resolve(),
                      shouldPolyfillPluralRules(LOCALES.NL) ? import('@formatjs/intl-pluralrules/locale-data/nl') : Promise.resolve(),
                  ]),
        [LOCALES.PL]: () =>
            this.cache.has(LOCALES.PL)
                ? Promise.all([Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve()])
                : Promise.all([
                      import('./pl').then((module: DynamicModule<typeof pl>) => {
                          this.setRawTranslations(LOCALES.PL, extractModuleDefaultExport(module) as unknown as Record<string, unknown>);
                      }),
                      import('date-fns/locale/pl').then((module) => {
                          this.dateUtilsCache.set(LOCALES.PL, module.pl);
                      }),
                      shouldPolyfillNumberFormat(LOCALES.PL) ? import('@formatjs/intl-numberformat/locale-data/pl') : Promise.resolve(),
                      shouldPolyfillListFormat(LOCALES.PL) ? import('@formatjs/intl-listformat/locale-data/pl') : Promise.resolve(),
                      shouldPolyfillPluralRules(LOCALES.PL) ? import('@formatjs/intl-pluralrules/locale-data/pl') : Promise.resolve(),
                  ]),
        [LOCALES.PT_BR]: () =>
            this.cache.has(LOCALES.PT_BR)
                ? Promise.all([Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve()])
                : Promise.all([
                      import('./pt-BR').then((module: DynamicModule<typeof ptBR>) => {
                          this.setRawTranslations(LOCALES.PT_BR, extractModuleDefaultExport(module) as unknown as Record<string, unknown>);
                      }),
                      import('date-fns/locale/pt-BR').then((module) => {
                          this.dateUtilsCache.set(LOCALES.PT_BR, module.ptBR);
                      }),
                      shouldPolyfillNumberFormat(LOCALES.PT_BR) ? import('@formatjs/intl-numberformat/locale-data/pt') : Promise.resolve(),
                      shouldPolyfillListFormat(LOCALES.PT_BR) ? import('@formatjs/intl-listformat/locale-data/pt') : Promise.resolve(),
                      shouldPolyfillPluralRules(LOCALES.PT_BR) ? import('@formatjs/intl-pluralrules/locale-data/pt') : Promise.resolve(),
                  ]),
        [LOCALES.ZH_HANS]: () =>
            this.cache.has(LOCALES.ZH_HANS)
                ? Promise.all([Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve(), Promise.resolve()])
                : Promise.all([
                      import('./zh-hans').then((module: DynamicModule<typeof zhHans>) => {
                          this.setRawTranslations(LOCALES.ZH_HANS, extractModuleDefaultExport(module) as unknown as Record<string, unknown>);
                      }),
                      import('date-fns/locale/zh-CN').then((module) => {
                          this.dateUtilsCache.set(LOCALES.ZH_HANS, module.zhCN);
                      }),
                      shouldPolyfillNumberFormat(LOCALES.ZH_HANS) ? import('@formatjs/intl-numberformat/locale-data/zh') : Promise.resolve(),
                      shouldPolyfillListFormat(LOCALES.ZH_HANS) ? import('@formatjs/intl-listformat/locale-data/zh') : Promise.resolve(),
                      shouldPolyfillPluralRules(LOCALES.ZH_HANS) ? import('@formatjs/intl-pluralrules/locale-data/zh') : Promise.resolve(),
                  ]),
    };

    public static getCurrentLocale() {
        return this.currentLocale;
    }

    /**
     * Returns the date-fns locale to format dates in, which is undefined until that locale's date-fns module has loaded.
     *
     * Callers pass the locale they are rendering with so that a formatted date re-renders when the user switches
     * language. That relies on `load()` populating `dateUtilsCache` before it sets `currentLocale`: the loader promise
     * resolves first, so by the time anything can ask for the new locale its date-fns module is already cached.
     */
    public static getDateFnsLocale(locale: Locale | undefined) {
        return locale ? this.dateUtilsCache.get(locale) : undefined;
    }

    public static load(locale: Locale) {
        if (this.currentLocale === locale) {
            return Promise.resolve();
        }
        const loaderPromise = this.loaders[locale];
        setAreTranslationsLoading(true);

        const localeSpan = getSpan(CONST.TELEMETRY.SPAN_LOCALE.ROOT);

        if (localeSpan) {
            startSpan(CONST.TELEMETRY.SPAN_LOCALE.TRANSLATIONS_LOAD, {
                name: CONST.TELEMETRY.SPAN_LOCALE.TRANSLATIONS_LOAD,
                op: CONST.TELEMETRY.SPAN_LOCALE.TRANSLATIONS_LOAD,
                parentSpan: localeSpan,
            });
        }

        // Retry through the shared recovery ladder: a locale chunk that 404s (stale app shell after a
        // deploy) would otherwise reject unhandled and permanently block the boot splash gate in Expensify.tsx.
        return retryDynamicImport(loaderPromise, `${LOCALE_RETRY_KEY_PREFIX}${locale}`)
            .then(() => {
                this.currentLocale = locale;
                // Set the default date-fns locale
                const dateUtilsLocale = this.dateUtilsCache.get(locale);
                if (dateUtilsLocale) {
                    setDefaultOptions({locale: dateUtilsLocale});
                }
                setAreTranslationsLoading(false);

                if (localeSpan) {
                    endSpan(CONST.TELEMETRY.SPAN_LOCALE.TRANSLATIONS_LOAD);
                }
            })
            .catch((error: unknown) => {
                if (localeSpan) {
                    endSpanWithAttributes(CONST.TELEMETRY.SPAN_LOCALE.TRANSLATIONS_LOAD, {[CONST.TELEMETRY.ATTRIBUTE_FAILED]: true});
                }

                // Recovery is exhausted: the locale never resolves and the boot splash intentionally stays up —
                // with no translations in memory any screen would render raw translation keys. Report the cause
                // so the stuck splash is diagnosable in Sentry.
                Sentry.captureException(error, {
                    fingerprint: ['locale-load-failed'],
                    extra: {locale},
                });
            });
    }

    public static get<TPath extends TranslationPaths>(key: TPath, locale?: Locale): FlatTranslationsObject[TPath] | null {
        const localeToUse = locale && this.rawCache.has(locale) ? locale : this.currentLocale;
        if (!localeToUse) {
            return null;
        }
        const resolvedCache = this.cache.get(localeToUse);
        if (resolvedCache?.has(key)) {
            const cached = resolvedCache.get(key);
            // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- cached value came from the typed locale dictionary
            return cached === MISSING_TRANSLATION ? null : ((cached as FlatTranslationsObject[TPath]) ?? null);
        }
        const raw = this.rawCache.get(localeToUse);
        if (!raw) {
            return null;
        }
        const resolved = resolveNestedTranslation(raw, key);
        resolvedCache?.set(key, resolved);
        // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- resolved value came from the typed locale dictionary
        return resolved === MISSING_TRANSLATION ? null : ((resolved as FlatTranslationsObject[TPath]) ?? null);
    }

    /**
     * Whether the current locale has a translation at this path. Use it before translating a path built from saved data.
     */
    public static hasTranslation(path: string): path is TranslationPaths {
        if (!this.currentLocale) {
            return false;
        }
        const resolvedCache = this.cache.get(this.currentLocale);
        if (resolvedCache?.has(path)) {
            return resolvedCache.get(path) !== MISSING_TRANSLATION;
        }
        const raw = this.rawCache.get(this.currentLocale);
        if (!raw) {
            return false;
        }
        const resolved = resolveNestedTranslation(raw, path);
        resolvedCache?.set(path, resolved);
        return resolved !== MISSING_TRANSLATION;
    }
}

export default IntlStore;
