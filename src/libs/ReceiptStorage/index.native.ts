import DateUtils from '@libs/DateUtils';
import {checkFileExistsWithReason} from '@libs/fileDownload/checkFileExists';
import {cleanFileName, isLocalFile} from '@libs/fileDownload/FileUtils';
import fileURIToPath from '@libs/fileURIToPath';
import getReceiptsUploadFolderPath from '@libs/getReceiptsUploadFolderPath';
import Log from '@libs/Log';
import {rand64} from '@libs/NumberUtils';
import {isRecord} from '@libs/ObjectUtils';

import {getAllIncludingOngoing} from '@userActions/PersistedRequests';

import ONYXKEYS from '@src/ONYXKEYS';
import type {MergeTransaction, Transaction} from '@src/types/onyx';

import type {OnyxCollection, OnyxEntry} from 'react-native-onyx';

import RNFS from 'react-native-fs';
import Onyx from 'react-native-onyx';

import type ReceiptStorage from './types';

import {toDurableName} from './durableFolder';
import {claimForRead} from './receiptUpgrades';

// A durable name is the bare filename inside the receipts folder. Never store a full path: iOS moves
// the app data container on most upgrades, so an absolute path stored before the upgrade names a
// directory the device no longer has, even though iOS carried the file itself across.

const SWEEP_IDLE_TIMEOUT_MS = 10000;
const LOCAL_SOURCE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

let hasLoadedApp = false;
let allTransactions: OnyxCollection<Transaction> | null = null;
let allTransactionDrafts: OnyxCollection<Transaction> | null = null;
let allSplitTransactionDrafts: OnyxCollection<Transaction> | null = null;
let allMergeTransactions: OnyxCollection<MergeTransaction> | null = null;
let pendingPruneDir: string | undefined;

// Specific enough that no adopted file carries them: `adopt` keeps the picked file's extension, so a plain
// `.backup` attachment would otherwise look like a swap leftover to the sweep.
const STAGED_SUFFIX = '.receipt-swap-staged';
const BACKUP_SUFFIX = '.receipt-swap-backup';

// RNFS `readDir` on the receipts folder costs ~1ms per file on Android and blocks every other native call
// while it runs, so the sweep lists this folder of pending swaps instead.
const PENDING_SWAPS_FOLDER = '.pending-receipt-swaps';

const swapsInFlight = new Map<string, Promise<unknown>>();

const committedSwaps = new Map<string, Promise<void>>();

async function waitForCommittedSwap(target: string) {
    await committedSwaps.get(target)?.catch(() => {});
}

async function verify(dir: string, name: string): Promise<string> {
    if (!name || !(await RNFS.exists(`${dir}/${name}`))) {
        throw new Error('[ReceiptStorage] file is not in durable storage');
    }
    return name;
}

const adopt: ReceiptStorage['adopt'] = async (uriOrPath, fileName) => {
    const dir = getReceiptsUploadFolderPath();
    if (!dir) {
        throw new Error('[ReceiptStorage] no receipts folder on this platform');
    }

    const sourcePath = fileURIToPath(uriOrPath);

    // The in-app camera saves captures straight into the receipts folder (see `captureReceipt`).
    const existingName = toDurableName(uriOrPath);
    if (existingName) {
        return verify(dir, existingName);
    }

    await RNFS.mkdir(dir);

    // Strip the characters (#, %, space) that make percent-encoding of the on-disk name ambiguous.
    // The user-visible filename travels on the file object `name` field and stays unchanged.
    const safeName = cleanFileName(fileName ?? sourcePath.split('/').pop() ?? '');
    const dotIndex = safeName.lastIndexOf('.');
    const uniqueName = dotIndex > 0 ? `${safeName.slice(0, dotIndex)}_${rand64()}${safeName.slice(dotIndex)}` : `${safeName}_${rand64()}`;

    // On Android the receipts folder sits on external storage while picked and cropped files sit in
    // the app cache, so this move can cross filesystems. RNFS falls back to copy-then-delete when the
    // rename fails, which react-native-blob-util's `mv` does not.
    await RNFS.moveFile(sourcePath, `${dir}/${uniqueName}`);

    return verify(dir, uniqueName);
};

const discard: ReceiptStorage['discard'] = async (uriOrPath) => {
    const path = fileURIToPath(uriOrPath);
    if (!(await RNFS.exists(path))) {
        return;
    }
    await RNFS.unlink(path);
};

async function discardLeftover(path: string): Promise<boolean> {
    try {
        await discard(path);
        return true;
    } catch (error) {
        Log.warn('[ReceiptStorage] could not delete a leftover receipt copy', {path, error: error instanceof Error ? error.message : String(error)});
        return false;
    }
}

async function restoreInterruptedSwap(target: string, {shouldWaitForRunningSwap = true} = {}): Promise<boolean> {
    if (await RNFS.exists(target)) {
        return true;
    }

    if (shouldWaitForRunningSwap && swapsInFlight.has(target)) {
        await swapsInFlight.get(target)?.catch(() => {});
        return RNFS.exists(target);
    }

    const backupPath = `${target}${BACKUP_SUFFIX}`;
    if (!(await RNFS.exists(backupPath))) {
        return RNFS.exists(target);
    }

    try {
        await RNFS.moveFile(backupPath, target);
    } catch (error) {
        Log.warn('[ReceiptStorage] could not put back a receipt left by an interrupted swap', {error: error instanceof Error ? error.message : String(error)});
        return RNFS.exists(target);
    }

    Log.info('[ReceiptStorage] put back a receipt left by an interrupted swap');
    return true;
}

async function swapFiles(dir: string, durableName: string, target: string, uriOrPath: string, shouldAbort?: () => boolean): Promise<string> {
    // Neither platform can move a file onto one that already exists. NSFileManager refuses and Android's
    // `renameTo` is unreliable, so stage the new bytes beside the receipt, then swap them in with two
    // renames inside the directory. The original keeps a second name until the swap succeeds.
    const stagedPath = `${target}${STAGED_SUFFIX}`;
    const backupPath = `${target}${BACKUP_SUFFIX}`;
    // An attempt that died mid-swap would leave these occupied, and iOS refuses an occupied destination.
    await discard(stagedPath);
    await discard(backupPath);
    await RNFS.moveFile(fileURIToPath(uriOrPath), stagedPath);

    if (shouldAbort?.()) {
        await discardLeftover(stagedPath);
        throw new Error('[ReceiptStorage] an upload claimed the receipt, so it was left as it stands');
    }

    let releaseCommitted: () => void = () => {};
    committedSwaps.set(
        target,
        new Promise<void>((resolve) => {
            releaseCommitted = resolve;
        }),
    );

    try {
        await RNFS.moveFile(target, backupPath);
        await RNFS.moveFile(stagedPath, target);
    } catch (error) {
        await discardLeftover(stagedPath);

        if (await RNFS.exists(target)) {
            throw error;
        }

        try {
            await RNFS.moveFile(backupPath, target);
        } catch (restoreError) {
            const reason = restoreError instanceof Error ? restoreError.message : String(restoreError);
            throw new Error(`[ReceiptStorage] could not restore the receipt, it is left at ${backupPath}: ${reason}`);
        }

        throw error;
    } finally {
        committedSwaps.delete(target);
        releaseCommitted();
    }

    await discardLeftover(backupPath);

    return verify(dir, durableName);
}

async function markSwapStarted(dir: string, durableName: string) {
    const pendingSwapsDir = `${dir}/${PENDING_SWAPS_FOLDER}`;
    await RNFS.mkdir(pendingSwapsDir);
    await RNFS.writeFile(`${pendingSwapsDir}/${durableName}`, '', 'utf8');
}

async function markSwapFinished(dir: string, durableName: string, target: string) {
    try {
        const [isInPlace, hasStaged, hasBackup] = await Promise.all([RNFS.exists(target), RNFS.exists(`${target}${STAGED_SUFFIX}`), RNFS.exists(`${target}${BACKUP_SUFFIX}`)]);
        if (!isInPlace || hasStaged || hasBackup) {
            return;
        }
        await discard(`${dir}/${PENDING_SWAPS_FOLDER}/${durableName}`);
    } catch (error) {
        Log.warn('[ReceiptStorage] could not clear a finished swap from the pending swaps', {error: error instanceof Error ? error.message : String(error)});
    }
}

async function swapIntoPlace(dir: string, durableName: string, target: string, uriOrPath: string, shouldAbort?: () => boolean): Promise<string> {
    await markSwapStarted(dir, durableName);
    try {
        return await swapFiles(dir, durableName, target, uriOrPath, shouldAbort);
    } finally {
        await markSwapFinished(dir, durableName, target);
    }
}

async function sweepInterruptedSwaps(dir: string) {
    const pendingSwapsDir = `${dir}/${PENDING_SWAPS_FOLDER}`;
    if (!(await RNFS.exists(pendingSwapsDir))) {
        return;
    }

    const names = (await RNFS.readDir(pendingSwapsDir)).map((entry) => entry.name);

    await Promise.all(
        names.map(async (name) => {
            const target = `${dir}/${name}`;
            const isRestored = await restoreInterruptedSwap(target, {shouldWaitForRunningSwap: false});
            const isStagedGone = await discardLeftover(`${target}${STAGED_SUFFIX}`);

            if (!isRestored) {
                if (isStagedGone && !(await RNFS.exists(`${target}${BACKUP_SUFFIX}`))) {
                    await discardLeftover(`${pendingSwapsDir}/${name}`);
                }
                return;
            }
            const isBackupGone = await discardLeftover(`${target}${BACKUP_SUFFIX}`);

            if (isStagedGone && isBackupGone) {
                await discardLeftover(`${pendingSwapsDir}/${name}`);
            }
        }),
    );
}

let leftoversSwept: Promise<void> | undefined;

function whenLeftoversSwept(dir: string): Promise<void> {
    leftoversSwept ??= sweepInterruptedSwaps(dir).catch((error: unknown) => {
        Log.warn('[ReceiptStorage] could not sweep leftover receipt copies', {error: error instanceof Error ? error.message : String(error)});
    });
    return leftoversSwept;
}

const overwrite: ReceiptStorage['overwrite'] = async (durableName, uriOrPath, shouldAbort) => {
    const dir = getReceiptsUploadFolderPath();
    if (!dir) {
        throw new Error('[ReceiptStorage] no receipts folder on this platform');
    }

    const target = `${dir}/${durableName}`;

    if (swapsInFlight.has(target)) {
        throw new Error('[ReceiptStorage] a swap is already running for this receipt');
    }

    const swap = (async () => {
        await whenLeftoversSwept(dir);
        await restoreInterruptedSwap(target, {shouldWaitForRunningSwap: false});
        await verify(dir, durableName);
        return swapIntoPlace(dir, durableName, target, uriOrPath, shouldAbort);
    })();
    swapsInFlight.set(target, swap);

    try {
        return await swap;
    } finally {
        swapsInFlight.delete(target);
    }
};

const toLocalUri: ReceiptStorage['toLocalUri'] = (durableName) => `file://${getReceiptsUploadFolderPath()}/${durableName}`;

const retain: ReceiptStorage['retain'] = () => {};

const holdWhileShown: ReceiptStorage['holdWhileShown'] = () => undefined;

const getLocalDurableName = (value: unknown) => (typeof value === 'string' && isLocalFile(value) ? toDurableName(value) : undefined);

function visitTransactionSources(transaction: OnyxEntry<Transaction>, visit: (value: unknown) => void) {
    visit(transaction?.receipt?.localSource);
    visit(transaction?.receipt?.source);
    for (const page of transaction?.receipt?.pages ?? []) {
        visit(page.source);
    }
    for (const error of Object.values(transaction?.errors ?? {})) {
        if (isRecord(error)) {
            visit(error.source);
        }
    }
}

function visitAllSources(visit: (value: unknown) => void) {
    for (const request of getAllIncludingOngoing()) {
        for (const value of Object.values(request.data ?? {})) {
            visit(value);
            if (isRecord(value)) {
                visit(value.uri);
                visit(value.source);
                visit(value.localSource);
            }
        }
    }
    for (const draft of Object.values(allTransactionDrafts ?? {})) {
        visitTransactionSources(draft, visit);
    }
    for (const splitDraft of Object.values(allSplitTransactionDrafts ?? {})) {
        visitTransactionSources(splitDraft, visit);
    }
    for (const mergeTransaction of Object.values(allMergeTransactions ?? {})) {
        visit(mergeTransaction?.receipt?.localSource);
        visit(mergeTransaction?.receipt?.source);
        for (const eligibleTransaction of mergeTransaction?.eligibleTransactions ?? []) {
            visitTransactionSources(eligibleTransaction, visit);
        }
    }
    for (const transaction of Object.values(allTransactions ?? {})) {
        visitTransactionSources(transaction, visit);
    }
}

function buildReferenceCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    visitAllSources((value) => {
        const name = getLocalDurableName(value);
        if (name) {
            counts.set(name, (counts.get(name) ?? 0) + 1);
        }
    });
    return counts;
}

function isReferencedAnywhere(durableName: string): boolean {
    let found = false;
    visitAllSources((value) => {
        if (found || getLocalDurableName(value) !== durableName) {
            return;
        }
        found = true;
    });
    return found;
}

async function pruneExpiredLocalSources(dir: string) {
    if (!hasLoadedApp || !allTransactions || !allTransactionDrafts || !allSplitTransactionDrafts || !allMergeTransactions) {
        pendingPruneDir = dir;
        return;
    }
    pendingPruneDir = undefined;
    const cutoff = DateUtils.getDBTime(Date.now() - LOCAL_SOURCE_RETENTION_MS);
    const candidates: Array<{transactionKey: string; durableName: string; target: string}> = [];
    for (const [transactionKey, transaction] of Object.entries(allTransactions)) {
        const durableName = getLocalDurableName(transaction?.receipt?.localSource);
        const remoteSource = transaction?.receipt?.source;
        const inserted = transaction?.inserted;
        if (!durableName || typeof remoteSource !== 'string' || !remoteSource || isLocalFile(remoteSource) || Object.keys(transaction?.errors ?? {}).length > 0) {
            continue;
        }
        const target = `${dir}/${durableName}`;
        if (!inserted || inserted >= cutoff || swapsInFlight.has(target)) {
            continue;
        }
        candidates.push({transactionKey, durableName, target});
    }
    if (candidates.length === 0) {
        return;
    }
    const counts = buildReferenceCounts();
    const updates: Record<string, {receipt: {localSource: null}}> = {};
    const filesToDiscard = new Set<string>();
    for (const {transactionKey, durableName, target} of candidates) {
        if (counts.get(durableName) !== 1) {
            continue;
        }
        updates[transactionKey] = {receipt: {localSource: null}};
        filesToDiscard.add(target);
    }
    if (Object.keys(updates).length === 0) {
        return;
    }
    // eslint-disable-next-line rulesdir/prefer-actions-set-data
    await Onyx.mergeCollection(ONYXKEYS.COLLECTION.TRANSACTION, updates);
    await Promise.all([...filesToDiscard].map((path) => discardLeftover(path)));
}

function maybeRunDeferredPrune() {
    if (!pendingPruneDir || !hasLoadedApp || !allTransactions || !allTransactionDrafts || !allSplitTransactionDrafts || !allMergeTransactions) {
        return;
    }
    const dir = pendingPruneDir;
    pendingPruneDir = undefined;
    requestIdleCallback(
        () => {
            pruneExpiredLocalSources(dir).catch((error: unknown) => {
                Log.warn('[ReceiptStorage] could not prune expired receipt copies at startup', {error: error instanceof Error ? error.message : String(error)});
            });
        },
        {timeout: SWEEP_IDLE_TIMEOUT_MS},
    );
}

Onyx.connectWithoutView({
    key: ONYXKEYS.HAS_LOADED_APP,
    callback: (value) => {
        hasLoadedApp = value === true;
        if (!hasLoadedApp) {
            pendingPruneDir = undefined;
            return;
        }
        maybeRunDeferredPrune();
    },
});
Onyx.connectWithoutView({
    key: ONYXKEYS.COLLECTION.TRANSACTION,
    callback: (value) => {
        allTransactions = value ?? {};
        maybeRunDeferredPrune();
    },
});
Onyx.connectWithoutView({
    key: ONYXKEYS.COLLECTION.TRANSACTION_DRAFT,
    callback: (value) => {
        allTransactionDrafts = value ?? {};
        maybeRunDeferredPrune();
    },
});
Onyx.connectWithoutView({
    key: ONYXKEYS.COLLECTION.SPLIT_TRANSACTION_DRAFT,
    callback: (value) => {
        allSplitTransactionDrafts = value ?? {};
        maybeRunDeferredPrune();
    },
});
Onyx.connectWithoutView({
    key: ONYXKEYS.COLLECTION.MERGE_TRANSACTION,
    callback: (value) => {
        allMergeTransactions = value ?? {};
        maybeRunDeferredPrune();
    },
});

const markUploaded: ReceiptStorage['markUploaded'] = (source) => {
    const durableName = toDurableName(source);
    const dir = getReceiptsUploadFolderPath();
    if (
        !durableName ||
        !dir ||
        !hasLoadedApp ||
        !allTransactions ||
        !allTransactionDrafts ||
        !allSplitTransactionDrafts ||
        !allMergeTransactions ||
        swapsInFlight.has(`${dir}/${durableName}`) ||
        isReferencedAnywhere(durableName)
    ) {
        return;
    }
    discardLeftover(`${dir}/${durableName}`);
};

const resolve: ReceiptStorage['resolve'] = (source) => {
    if (typeof source !== 'string') {
        return undefined;
    }
    if (!isLocalFile(source)) {
        return source;
    }
    const durableName = toDurableName(source);
    return durableName ? toLocalUri(durableName) : source;
};

const settle: ReceiptStorage['settle'] = async (durableName) => {
    if (!durableName) {
        return;
    }

    claimForRead(durableName);

    const dir = getReceiptsUploadFolderPath();
    if (!dir) {
        return;
    }

    await waitForCommittedSwap(`${dir}/${durableName}`);
};

const locate: ReceiptStorage['locate'] = async (source) => {
    const uri = resolve(source);
    if (!uri) {
        return undefined;
    }

    if (isLocalFile(uri)) {
        const dir = getReceiptsUploadFolderPath();
        const target = fileURIToPath(uri);

        if (dir) {
            whenLeftoversSwept(dir).catch(() => {});
        }

        await settle(target.split('/').pop() ?? '');
    }

    if ((await checkFileExistsWithReason(uri)).exists) {
        return uri;
    }

    if (!isLocalFile(uri) || !(await restoreInterruptedSwap(fileURIToPath(uri)))) {
        return undefined;
    }

    return uri;
};

const recheckAfterSwap: ReceiptStorage['recheckAfterSwap'] = async (source) => {
    const uri = resolve(source);
    if (!uri || !isLocalFile(uri)) {
        return false;
    }

    const target = fileURIToPath(uri);
    try {
        await swapsInFlight.get(target)?.catch(() => {});
        return await restoreInterruptedSwap(target);
    } catch (error) {
        Log.warn('[ReceiptStorage] could not recheck a receipt after a failed read', {error: error instanceof Error ? error.message : String(error)});
        return false;
    }
};

const sweepLeftovers: ReceiptStorage['sweepLeftovers'] = async () => {
    try {
        const dir = getReceiptsUploadFolderPath();
        if (!dir) {
            return;
        }

        await new Promise<void>((onIdle) => {
            requestIdleCallback(() => onIdle(), {timeout: SWEEP_IDLE_TIMEOUT_MS});
        });
        await whenLeftoversSwept(dir);
        await pruneExpiredLocalSources(dir);
    } catch (error) {
        Log.warn('[ReceiptStorage] could not sweep leftover receipt copies at startup', {error: error instanceof Error ? error.message : String(error)});
    }
};

const receiptStorage: ReceiptStorage = {adopt, overwrite, discard, locate, settle, recheckAfterSwap, toLocalUri, retain, resolve, holdWhileShown, markUploaded, sweepLeftovers};

export default receiptStorage;
