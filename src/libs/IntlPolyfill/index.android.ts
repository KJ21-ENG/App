import {schedulePostSplashWork} from '@libs/startupPreload';

import type IntlPolyfill from './types';

import polyfillDateTimeFormatRange from './polyfillDateTimeFormatRange';
import polyfillListFormat from './polyfillListFormat';

let areSecondaryIntlPolyfillsInstalled = false;

/**
 * Installs FormatJS Locale, PluralRules, and ListFormat polyfills + English locale data on demand
 * on Android instead of running synchronously during cold-start boot.
 */
function ensureAndroidIntlPolyfills(): void {
    if (areSecondaryIntlPolyfillsInstalled) {
        return;
    }
    areSecondaryIntlPolyfillsInstalled = true;

    require('@formatjs/intl-locale/polyfill-force');

    require('@formatjs/intl-pluralrules/polyfill-force');
    // Load en Locale data for safety fallback
    require('@formatjs/intl-pluralrules/locale-data/en');

    polyfillListFormat();
}

/**
 * Polyfill the Intl API, always performed for native devices.
 */
const intlPolyfill: IntlPolyfill = () => {
    // Only patch DateTimeFormat.formatRange lazily right away (cheap wrapper); defer heavy
    // FormatJS Locale/PluralRules/ListFormat polyfills until first use or post-splash.
    polyfillDateTimeFormatRange();
    schedulePostSplashWork(ensureAndroidIntlPolyfills);
};

export default intlPolyfill;
export {ensureAndroidIntlPolyfills};
