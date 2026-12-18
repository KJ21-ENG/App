import {isSupportedLocale} from '@src/CONST/LOCALES';
import IntlStore from '@src/languages/IntlStore';
import ONYXKEYS from '@src/ONYXKEYS';
import type Locale from '@src/types/onyx/Locale';

import {Linking, Platform} from 'react-native';
import Onyx from 'react-native-onyx';

import {getDevicePreferredLocale} from './Localize';
import migrateOnyx from './migrateOnyx';
import NativeModules from './NativeModules';

type PostSplashEntry = {
    task: () => void;
    delayMs: number;
};

let sharedInitialURLPromise: Promise<string | null> | undefined;
let cachedInitialURL: string | null | undefined;
let hasCachedInitialURL = false;
let postSplashFlushed = false;
const postSplashTasks: PostSplashEntry[] = [];
let headlessFallbackTimer: ReturnType<typeof setTimeout> | undefined;
let didStartPreload = false;

/**
 * Returns a single shared Linking.getInitialURL() promise so InitialURLContextProvider and
 * DeepLinkHandler do not issue redundant native Intent reads on cold start.
 */
function getSharedInitialURL(): Promise<string | null> {
    if (!sharedInitialURLPromise) {
        sharedInitialURLPromise = Linking.getInitialURL()
            .then((url) => {
                cachedInitialURL = url ?? null;
                hasCachedInitialURL = true;
                return cachedInitialURL;
            })
            .catch(() => {
                cachedInitialURL = null;
                hasCachedInitialURL = true;
                return null;
            });
    }
    return sharedInitialURLPromise;
}

/**
 * Synchronous accessor for the initial URL if getSharedInitialURL() has already settled.
 */
function getCachedInitialURL(): {resolved: boolean; url: string | null | undefined} {
    return {resolved: hasCachedInitialURL, url: cachedInitialURL};
}

/**
 * Schedules non-critical background startup work to run after the boot splash has hidden and
 * first-screen frames settle. Includes a safety timer for headless background wake-ups.
 */
function schedulePostSplashWork(task: () => void, delayMs = 0): void {
    if (postSplashFlushed) {
        if (delayMs > 0) {
            setTimeout(task, delayMs);
        } else {
            task();
        }
        return;
    }
    postSplashTasks.push({task, delayMs});
    if (!headlessFallbackTimer) {
        headlessFallbackTimer = setTimeout(() => {
            flushPostSplashWork();
        }, 5000);
    }
}

/**
 * Flushes deferred background startup tasks in staggered, non-blocking ticks once the first
 * screen has drawn so post-splash housekeeping never stalls first-frame paint or first tap.
 */
function flushPostSplashWork(): void {
    if (postSplashFlushed) {
        return;
    }
    postSplashFlushed = true;
    if (headlessFallbackTimer) {
        clearTimeout(headlessFallbackTimer);
        headlessFallbackTimer = undefined;
    }

    const entries = postSplashTasks.splice(0, postSplashTasks.length).sort((a, b) => a.delayMs - b.delayMs);

    const runOne = (fn: () => void) => {
        try {
            fn();
        } catch {
            // Keep remaining deferred tasks running if one throws
        }
    };

    const scheduleFlush = () => {
        // Trigger deferred Onyx bulk collection hydration (reportActions_*, reportMetadata_*, etc.)
        // and deferred Android native SDKs (Sentry native, Airship/WorkManager, EmojiCompat, NitroAutoPrefetch).
        setTimeout(() => {
            const hydrateDeferred = (globalThis as {__hydrateOnyxDeferredBootData?: () => void}).__hydrateOnyxDeferredBootData;
            if (typeof hydrateDeferred === 'function') {
                runOne(hydrateDeferred);
            }
            if (Platform.OS === 'android') {
                runOne(() => NativeModules.AppStateTracker?.initPostSplashNativeServices?.());
            }
        }, 250);

        let staggerOffset = 120;
        for (const entry of entries) {
            const targetDelay = Math.max(staggerOffset, entry.delayMs);
            setTimeout(() => runOne(entry.task), targetDelay);
            staggerOffset += 35;
        }
    };

    // Wait two animation frames so Android's Choreographer finishes committing the Fully drawn frame first.
    requestAnimationFrame(() => {
        requestAnimationFrame(scheduleFlush);
    });
}

/**
 * Starts critical-path async I/O immediately after Onyx.init() (before telemetry and React mount)
 * so native Intent, migration check, and locale loading overlap with JS module eval.
 */
function startStartupPreload(): void {
    if (didStartPreload) {
        return;
    }
    didStartPreload = true;

    getSharedInitialURL();
    migrateOnyx();

    const localeConnection = Onyx.connectWithoutView({
        key: ONYXKEYS.NVP_PREFERRED_LOCALE,
        callback: (nvpPreferredLocale) => {
            localeConnection.unsubscribe();
            let localeToLoad: Locale;
            if (nvpPreferredLocale && isSupportedLocale(nvpPreferredLocale)) {
                localeToLoad = nvpPreferredLocale;
            } else {
                const deviceLocale = getDevicePreferredLocale();
                localeToLoad = isSupportedLocale(deviceLocale) ? deviceLocale : 'en';
            }
            IntlStore.load(localeToLoad);
        },
    });
}

export {getCachedInitialURL, getSharedInitialURL, schedulePostSplashWork, flushPostSplashWork, startStartupPreload};
