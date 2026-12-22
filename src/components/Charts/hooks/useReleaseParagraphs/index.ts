import {useEffect} from 'react';
import {scheduleOnUI} from 'react-native-worklets';

import type UseReleaseParagraphs from './types';

/**
 * Disposes a set of drawn paragraphs once a newer set has replaced it or the chart has unmounted.
 * On web, paragraphs live in CanvasKit's WASM memory, which the garbage collector can't reclaim.
 */
const useReleaseParagraphs: UseReleaseParagraphs = (paragraphs) => {
    useEffect(
        () => () => {
            // Skia queues its draws with the same scheduler, so any draw that still uses these paragraphs runs first.
            scheduleOnUI(() => {
                'worklet';

                for (const {para} of paragraphs) {
                    para?.dispose();
                }
            });
        },
        [paragraphs],
    );
};

export default useReleaseParagraphs;
