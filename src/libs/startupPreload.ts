import CONST from '@src/CONST';
import {isSupportedLocale} from '@src/CONST/LOCALES';
import IntlStore from '@src/languages/IntlStore';
import ONYXKEYS from '@src/ONYXKEYS';
import type Locale from '@src/types/onyx/Locale';

import {InteractionManager, Linking} from 'react-native';
import Onyx from 'react-native-onyx';

import {getDevicePreferredLocale} from './Localize';
import migrateOnyx from './migrateOnyx';

type PostSplashTask = () => void;

let sharedInitialURLPromise: Promise<string | null> | undefined;
let postSplashFlushed = false;
const postSplashTasks: PostSplashTask[] = [];
let headlessFallbackTimer: ReturnType<typeof setTimeout> | undefined;
let didStartPreload = false;

/**
 * Returns a single shared Linking.getInitialURL() promise so InitialURLContextProvider and
 * DeepLinkHandler do not issue redundant native Intent reads on cold start.
 */
function getSharedInitialURL(): Promise<string | null> {
    if (!sharedInitialURLPromise) {
        sharedInitialURLPromise = Linking.getInitialURL().catch(() => null);
    }
    return sharedInitialURLPromise;
}

/**
 * Schedules non-critical background startup work to run after the boot splash has hidden and
 * first-screen interactions settle. Includes a safety timer for headless background wake-ups.
 */
function schedulePostSplashWork(task: PostSplashTask): void {
    if (postSplashFlushed) {
        task();
        return;
    }
    postSplashTasks.push(task);
    if (!headlessFallbackTimer) {
        headlessFallbackTimer = setTimeout(() => {
            flushPostSplashWork();
        }, 5000);
    }
}

/**
 * Flushes deferred background startup tasks once the first screen is visible.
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

    const tasks = postSplashTasks.splice(0, postSplashTasks.length);
    const runBatch = () => {
        for (const task of tasks) {
            try {
                task();
            } catch {
                // Keep remaining deferred tasks running if one throws
            }
        }
    };

    if (typeof InteractionManager?.runAfterInteractions === 'function') {
        InteractionManager.runAfterInteractions(() => {
            setTimeout(runBatch, 0);
        });
    } else {
        setTimeout(runBatch, 0);
    }
}

/**
 * Starts critical-path async I/O immediately after Onyx.init() (before Sentry, middlewares, and
 * React mount) so native Intent, migration check, and locale loading overlap with JS module eval.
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
                localeToLoad = isSupportedLocale(deviceLocale) ? deviceLocale : CONST.LOCALES.DEFAULT;
            }
            IntlStore.load(localeToLoad);
        },
    });
}

export {getSharedInitialURL, schedulePostSplashWork, flushPostSplashWork, startStartupPreload};
