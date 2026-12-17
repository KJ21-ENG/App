import BootSplash from '@libs/BootSplash';

import {useEffect, useRef} from 'react';

import type {SplashScreenHiderProps, SplashScreenHiderReturnType} from './types';

/**
 * Android-specific splash screen hider: relies on BootSplashDialog's native RenderThread fade
 * rather than mounting a duplicate Reanimated + ImageSVG JS overlay or blocking on scheduleOnRN.
 */
function SplashScreenHider({onHide, shouldHideSplash}: SplashScreenHiderProps): SplashScreenHiderReturnType {
    const hideHasBeenCalled = useRef(false);

    useEffect(() => {
        if (!shouldHideSplash || hideHasBeenCalled.current) {
            return;
        }
        hideHasBeenCalled.current = true;
        BootSplash.hide().finally(() => {
            onHide();
        });
    }, [shouldHideSplash, onHide]);

    return null;
}

export default SplashScreenHider;
