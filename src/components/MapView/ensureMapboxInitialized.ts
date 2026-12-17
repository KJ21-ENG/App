import {isRecord} from '@libs/ObjectUtils';

import {NativeModules, Platform} from 'react-native';

let initialized = false;

/**
 * Triggers lazy Mapbox Maps & Common initialization on Android before the first MapView or Mapbox API call.
 */
function ensureMapboxInitialized(): void {
    if (initialized || Platform.OS !== 'android') {
        return;
    }
    const appStateTracker: unknown = NativeModules.AppStateTracker;
    if (isRecord(appStateTracker) && typeof appStateTracker.ensureMapboxInitialized === 'function') {
        initialized = Boolean(appStateTracker.ensureMapboxInitialized.call(appStateTracker));
    } else {
        initialized = true;
    }
}

export default ensureMapboxInitialized;
