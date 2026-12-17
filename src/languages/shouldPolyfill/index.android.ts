import {ensureAndroidIntlPolyfills} from '@libs/IntlPolyfill/index.android';

import {LOCALES} from '@src/CONST/LOCALES';
import type {Locale} from '@src/CONST/LOCALES';

import {shouldPolyfillListFormat as baseShouldPolyfillListFormat, shouldPolyfillPluralRules as baseShouldPolyfillPluralRules} from './nativeLocaleGuards';

/** Android never installs the Intl.NumberFormat polyfill (see IntlPolyfill/index.android.ts), so its locale data is never needed. */
function shouldPolyfillNumberFormat(): boolean {
    return false;
}

function shouldPolyfillListFormat(locale: Locale): boolean {
    if (!('ListFormat' in Intl)) {
        if (locale === LOCALES.EN) {
            return false;
        }
        ensureAndroidIntlPolyfills();
    }
    return baseShouldPolyfillListFormat(locale);
}

function shouldPolyfillPluralRules(locale: Locale): boolean {
    if (!('PluralRules' in Intl)) {
        if (locale === LOCALES.EN) {
            return false;
        }
        ensureAndroidIntlPolyfills();
    }
    return baseShouldPolyfillPluralRules(locale);
}

export {shouldPolyfillNumberFormat, shouldPolyfillListFormat, shouldPolyfillPluralRules};
