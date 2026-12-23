import type GyroscopeSettings from './types';

// By default the phone sends a reading up to 200 times a second, also while it lies still, and each one wakes the UI thread.
// The welcome background springs to its new position, so 20 readings a second are enough when each one counts for the frames since the previous one.
const gyroscopeSettings: GyroscopeSettings = {
    sensorConfig: {interval: 50},
    shouldCountElapsedFrames: true,
};

export default gyroscopeSettings;
