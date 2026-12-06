import {DeviceEventEmitter, Platform} from 'react-native';
import RNFS from 'react-native-fs';

type StreamEvent = {streamId?: string; event?: string; detail?: string};
type Counts = {bytes: number; count: number; firstMs: number; lastMs: number; ended: boolean};

let diagnosticsEnabled = false;
let captureNumber = 0;
const counts = new Map<string, Counts>();

function markGalleryBenchmark(stage: string, fields: Record<string, unknown> = {}) {
    console.warn(`[GALLERY_BENCH] ${JSON.stringify({stage, atMs: Date.now(), ...fields})}`);
}

function streamSnapshot(stage: string) {
    markGalleryBenchmark(stage, {capture: captureNumber, streams: Object.fromEntries(counts)});
}

// Use the external app-files flag only for separate diagnostic trials. Ordinary timed trials have no event listener.
if (Platform.OS === 'android' && RNFS.ExternalDirectoryPath) {
    RNFS.exists(`${RNFS.ExternalDirectoryPath}/gallery-header-qa.enabled`).then((enabled) => {
        diagnosticsEnabled = enabled;
        if (enabled) {
            DeviceEventEmitter.addListener('ReactNativeBlobUtilFilesystem', (raw: StreamEvent | string) => {
                if (!captureNumber) {
                    return;
                }
                const event = typeof raw === 'string' ? JSON.parse(raw) as StreamEvent : raw;
                if (!event.streamId) {
                    return;
                }
                const now = Date.now();
                if (event.event === 'data') {
                    const entry = counts.get(event.streamId) ?? {bytes: 0, count: 0, firstMs: now, lastMs: now, ended: false};
                    entry.count += 1;
                    if (typeof event.detail === 'string') {
                        const base64 = event.detail;
                        const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
                        entry.bytes += Math.floor(base64.length * 3 / 4) - padding;
                    }
                    entry.lastMs = now;
                    counts.set(event.streamId, entry);
                } else if (event.event === 'end' || event.event === 'error') {
                    const entry = counts.get(event.streamId);
                    if (entry) {
                        entry.ended = true;
                        streamSnapshot(event.event);
                    }
                }
            });
        }
        markGalleryBenchmark('observer-ready', {enabled});
    }).catch(() => markGalleryBenchmark('observer-unavailable'));
}

function markGalleryResult(sizes: Array<number | undefined>) {
    captureNumber += 1;
    counts.clear();
    markGalleryBenchmark('gallery-result', {capture: captureNumber, sizes, diagnosticsEnabled});
    if (diagnosticsEnabled) {
        const selected = captureNumber;
        for (const delay of [1000, 10000, 30000, 60000, 120000]) {
            setTimeout(() => {
                if (captureNumber === selected) {
                    streamSnapshot('sample');
                }
            }, delay);
        }
    }
}

export {markGalleryBenchmark, markGalleryResult};
