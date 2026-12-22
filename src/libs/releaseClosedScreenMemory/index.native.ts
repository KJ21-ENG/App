import TransitionTracker from '@libs/Navigation/TransitionTracker';

import {scheduleOnRN, scheduleOnUI} from 'react-native-worklets';

type HeapStats = Record<string, unknown>;

type RuntimeGlobals = {
    gc?: () => void;
    HermesInternal?: {getInstrumentedStats?: () => HeapStats};
    nativeLoggingHook?: (message: string, level: number) => void;
    performance: {now: () => number};
};

/** Measurement only: `console` calls are stripped from release builds, so this writes to logcat (tag ReactNativeJS) directly. */
function logCollection(message: string) {
    (globalThis as unknown as RuntimeGlobals).nativeLoggingHook?.(message, 1);
}

/**
 * Reanimated copies a handle to each animated view into the UI runtime. The handle keeps the native views of a closed
 * screen in memory until that runtime collects garbage, which it rarely does by itself because its own heap stays small.
 * See https://github.com/software-mansion/react-native-reanimated/issues/11501.
 */
function releaseClosedScreenMemory() {
    TransitionTracker.runAfterTransitions({
        callback: () =>
            scheduleOnUI(() => {
                'worklet';

                const runtime = globalThis as unknown as RuntimeGlobals;
                const before = runtime.HermesInternal?.getInstrumentedStats?.();
                const startedAt = runtime.performance.now();
                runtime.gc?.();
                const duration = runtime.performance.now() - startedAt;
                const after = runtime.HermesInternal?.getInstrumentedStats?.();

                scheduleOnRN(
                    logCollection,
                    `[ui-gc] available=${!!runtime.gc} ms=${duration.toFixed(1)} usedBefore=${String(before?.js_allocatedBytes)} usedAfter=${String(after?.js_allocatedBytes)} collections=${String(after?.js_numGCs)}`,
                );
            }),
    });
}

export default releaseClosedScreenMemory;
