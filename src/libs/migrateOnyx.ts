import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';

import Onyx from 'react-native-onyx';

import Log from './Log';
import {endSpan, getSpan, startSpan} from './telemetry/activeSpans';

const CURRENT_ONYX_MIGRATION_VERSION = 9;

let inFlightMigrationPromise: Promise<void> | undefined;
let migrationComplete = false;

function isOnyxMigrationComplete(): boolean {
    return migrationComplete;
}

function readMigrationVersion(): Promise<number | undefined> {
    return new Promise((resolve) => {
        const connection = Onyx.connectWithoutView({
            key: ONYXKEYS.ONYX_MIGRATION_VERSION,
            callback: (version) => {
                connection.unsubscribe();
                resolve(version);
            },
        });
    });
}

function runAllMigrations(): Promise<void> {
    // Load migration modules lazily so returning cold starts never evaluate react-native-fs
    // or scan full POLICY / TRANSACTION collections.
    const migrationPromises: Array<() => Promise<void>> = [
        require<{default: () => Promise<void>}>('./migrations/MoveFilesOutOfDocuments').default,
        require<{default: () => Promise<void>}>('./migrations/ReplaceShouldUseStagingServerWithActiveServer').default,
        require<{default: () => Promise<void>}>('./migrations/SeedSearchSnapshotAccess').default,
        require<{default: () => Promise<void>}>('./migrations/MoveSearchQueryByHashToSnapshots').default,
        require<{default: () => Promise<void>}>('./migrations/RenameLegacySageIntacctExportDate').default,
        require<{default: () => Promise<void>}>('./migrations/RemoveSearchRowFieldsFromTransactions').default,
        require<{default: () => Promise<void>}>('./migrations/RemoveNonArrayFrequentlyUsedEmojis').default,
        require<{default: () => Promise<void>}>('./migrations/RemoveReportAttributesDerivedValue').default,
        require<{default: () => Promise<void>}>('./migrations/RemoveNonPersonalAndWorkspaceCardList').default,
    ];

    return migrationPromises
        .reduce<Promise<void | void[]>>((previousPromise, migrationPromise) => {
            return previousPromise.then(() => {
                return migrationPromise();
            });
        }, Promise.resolve())
        .then(() => {
            // eslint-disable-next-line rulesdir/prefer-actions-set-data
            return Onyx.set(ONYXKEYS.ONYX_MIGRATION_VERSION, CURRENT_ONYX_MIGRATION_VERSION);
        });
}

export default function migrateOnyx(): Promise<void> {
    if (inFlightMigrationPromise) {
        return inFlightMigrationPromise;
    }

    const startTime = Date.now();
    Log.info('[Migrate Onyx] start');

    inFlightMigrationPromise = new Promise<void>((resolve) => {
        startSpan(CONST.TELEMETRY.SPAN_BOOTSPLASH.ONYX_MIGRATIONS, {
            name: CONST.TELEMETRY.SPAN_BOOTSPLASH.ONYX_MIGRATIONS,
            op: CONST.TELEMETRY.SPAN_BOOTSPLASH.ONYX_MIGRATIONS,
            parentSpan: getSpan(CONST.TELEMETRY.SPAN_BOOTSPLASH.ONYX),
        });

        readMigrationVersion()
            .then((storedVersion) => {
                if (storedVersion === CURRENT_ONYX_MIGRATION_VERSION) {
                    return;
                }
                return runAllMigrations();
            })
            .then(() => {
                migrationComplete = true;
                const timeElapsed = Date.now() - startTime;
                Log.info(`[Migrate Onyx] finished in ${timeElapsed}ms`);
                resolve();
            })
            .finally(() => {
                endSpan(CONST.TELEMETRY.SPAN_BOOTSPLASH.ONYX_MIGRATIONS);
            });
    });

    return inFlightMigrationPromise;
}

export {isOnyxMigrationComplete};
