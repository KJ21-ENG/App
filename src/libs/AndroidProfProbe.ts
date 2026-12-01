/* Fork QA build only: lets a tester start and stop Hermes's sampling profiler from adb. Never part of a pull request. */
/* eslint-disable */
// @ts-nocheck
//
// A tester creates an empty file in <app external files dir>/prof-cmd/:
//   start          starts the sampling profiler
//   stop-<name>    stops it and writes the trace to <app external files dir>/profiles/<name>.json
// The probe looks for such files twice a second, does nothing else, and never touches app data.

const RNFS = require('react-native-fs');
const {TurboModuleRegistry} = require('react-native');

const DIR = RNFS && RNFS.ExternalDirectoryPath;
const TAG = '[L3_PROF_PROBE]';

function say(line) {
    try {
        console.warn(`${TAG} ${line}`);
    } catch (e) {
        // nothing
    }
}

function short(value) {
    try {
        const text = JSON.stringify(value);
        return text === undefined ? 'undefined' : text.slice(0, 300);
    } catch (e) {
        return String(value);
    }
}

let busy = false;

async function tick() {
    if (busy || !DIR) {
        return;
    }
    busy = true;
    try {
        const dir = `${DIR}/prof-cmd`;
        if (!(await RNFS.exists(dir))) {
            return;
        }
        const items = await RNFS.readDir(dir);
        for (const item of items) {
            const match = /^(start|stop-([\w.-]+))$/.exec(item.name);
            await RNFS.unlink(item.path).catch(() => {});
            if (!match) {
                continue;
            }
            const sentry = TurboModuleRegistry && TurboModuleRegistry.get ? TurboModuleRegistry.get('RNSentry') : null;
            if (match[1] === 'start') {
                const result = sentry && sentry.startProfiling ? sentry.startProfiling(false) : 'no startProfiling';
                say(`start ${short(result)}`);
            } else {
                const result = sentry && sentry.stopProfiling ? sentry.stopProfiling() : null;
                if (result && result.profile) {
                    await RNFS.mkdir(`${DIR}/profiles`).catch(() => {});
                    await RNFS.writeFile(`${DIR}/profiles/${match[2]}.json`, result.profile, 'utf8');
                    say(`stop ${match[2]} bytes=${result.profile.length}`);
                } else {
                    say(`stop ${match[2]} failed ${short(result)}`);
                }
            }
        }
    } catch (e) {
        say(`error ${String(e)}`);
    } finally {
        busy = false;
    }
}

setInterval(tick, 500);
say(`ready dir=${DIR}`);
