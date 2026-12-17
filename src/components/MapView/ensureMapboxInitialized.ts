import {NativeModules, Platform} from 'react-native';

type AppStateTrackerNativeModule = {
    ensureMapboxInitialized?: () => boolean;
};

let initialized = false;

/**
 * Triggers lazy Mapbox Maps & Common initialization on Android before the first MapView or Mapbox API call.
 */
function ensureMapboxInitialized(): void {
    if (initialized || Platform.OS !== 'android') {
        return;
    }
    const appStateTracker = NativeModules.AppStateTracker as AppStateTrackerNativeModule | undefined;
    if (appStateTracker?.ensureMapboxInitialized) {
        initialized = appStateTracker.ensureMapboxInitialized();
    } else {
        initialized = true;
    }
}

export default ensureMapboxInitialized;
