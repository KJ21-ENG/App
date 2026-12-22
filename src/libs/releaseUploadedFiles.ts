import ONYXKEYS from '@src/ONYXKEYS';
import type {MergeTransaction, Transaction} from '@src/types/onyx';
import type {AnyRequest} from '@src/types/onyx/Request';
import type Response from '@src/types/onyx/Response';

import type {OnyxCollection, OnyxKey} from 'react-native-onyx';

import Onyx from 'react-native-onyx';

import {getCurrentFlushPromise} from './actions/QueuedOnyxUpdates';
import {isRecord} from './ObjectUtils';
import ReceiptStorage from './ReceiptStorage';

let transactions: OnyxCollection<Transaction>;
let transactionDrafts: OnyxCollection<Transaction>;
let splitTransactionDrafts: OnyxCollection<Transaction>;
let mergeTransactions: OnyxCollection<MergeTransaction>;

// We use `connectWithoutView` because these are read only after an upload, never by a screen.
Onyx.connectWithoutView({
    key: ONYXKEYS.COLLECTION.TRANSACTION,
    callback: (value) => (transactions = value),
});
Onyx.connectWithoutView({
    key: ONYXKEYS.COLLECTION.TRANSACTION_DRAFT,
    callback: (value) => (transactionDrafts = value),
});
Onyx.connectWithoutView({
    key: ONYXKEYS.COLLECTION.SPLIT_TRANSACTION_DRAFT,
    callback: (value) => (splitTransactionDrafts = value),
});
Onyx.connectWithoutView({
    key: ONYXKEYS.COLLECTION.MERGE_TRANSACTION,
    callback: (value) => (mergeTransactions = value),
});

/**
 * Whether an expense, draft, split draft, or merge draft still has only this local copy. Happens when a tracked expense
 * is submitted before its upload is done, when an in-flight split or merge copies the receipt, or when the server refuses
 * a new receipt and puts the first one back.
 */
function isOnlyCopy(localSource: string): boolean {
    if ([transactions, transactionDrafts, splitTransactionDrafts].some((collection) => Object.values(collection ?? {}).some((transaction) => transaction?.receipt?.source === localSource))) {
        return true;
    }
    return Object.values(mergeTransactions ?? {}).some(
        (mergeTransaction) =>
            mergeTransaction?.receipt?.source === localSource || mergeTransaction?.eligibleTransactions?.some((transaction) => transaction?.receipt?.source === localSource),
    );
}

/** Whether the answer to an upload carries the server's own copy: the remote receipt, or the stored message with its attachments. */
function hasServerCopy(data: Record<string, unknown>, onyxData: Response<OnyxKey>['onyxData']): boolean {
    return !!onyxData?.some(({key, value}) => {
        const update: unknown = value;
        if (!isRecord(update)) {
            return false;
        }
        if (key.startsWith(ONYXKEYS.COLLECTION.TRANSACTION)) {
            return isRecord(update.receipt) && !!update.receipt.source;
        }
        return !data.transactionID && key.startsWith(ONYXKEYS.COLLECTION.REPORT_ACTIONS) && !!update[String(data.reportActionID)];
    });
}

/**
 * On web, an object URL keeps the whole file in memory until the tab closes. After a successful upload,
 * wait until the server's data has replaced the local source in Onyx, then let go of the local copy.
 */
function releaseUploadedFiles({data = {}}: AnyRequest, response: Response<OnyxKey>) {
    const sources = new Set(
        Object.values(data).flatMap((value) => (isRecord(value) ? [value.uri, value.source].filter((source): source is string => typeof source === 'string' && !!source) : [])),
    );
    if (sources.size === 0 || !hasServerCopy(data, response.onyxData)) {
        return;
    }
    getCurrentFlushPromise()
        .then(() => {
            for (const localSource of sources) {
                if (!isOnlyCopy(localSource)) {
                    ReceiptStorage.markUploaded(localSource);
                }
            }
        })
        // The server's data was not applied, so the screens still need the local copy.
        .catch(() => {});
}

export default releaseUploadedFiles;
