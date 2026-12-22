import ONYXKEYS from '@src/ONYXKEYS';
import type {MergeTransaction, SearchResults, Transaction} from '@src/types/onyx';
import type {AnyRequest} from '@src/types/onyx/Request';
import type Response from '@src/types/onyx/Response';

import type {OnyxCollection, OnyxKey} from 'react-native-onyx';

import Onyx from 'react-native-onyx';

import {getCurrentFlushPromise} from './actions/QueuedOnyxUpdates';
import {isRecord} from './ObjectUtils';
import ReceiptStorage from './ReceiptStorage';

const transactionCollections: Record<string, OnyxCollection<Transaction>> = {};
let mergeTransactions: OnyxCollection<MergeTransaction>;
let snapshots: OnyxCollection<SearchResults>;

// We use `connectWithoutView` because these are read only after an upload finishes, never during render.
Onyx.connectWithoutView({key: ONYXKEYS.COLLECTION.TRANSACTION, callback: (value) => (transactionCollections.transactions = value)});
Onyx.connectWithoutView({key: ONYXKEYS.COLLECTION.TRANSACTION_DRAFT, callback: (value) => (transactionCollections.drafts = value)});
Onyx.connectWithoutView({key: ONYXKEYS.COLLECTION.SPLIT_TRANSACTION_DRAFT, callback: (value) => (transactionCollections.splits = value)});
Onyx.connectWithoutView({key: ONYXKEYS.COLLECTION.MERGE_TRANSACTION, callback: (value) => (mergeTransactions = value)});
Onyx.connectWithoutView({key: ONYXKEYS.COLLECTION.SNAPSHOT, callback: (value) => (snapshots = value)});

function valuesOf(value: unknown): unknown[] {
    return isRecord(value) ? Object.values(value) : [];
}

function hasLocalReceipt(entry: unknown, localSource: string): boolean {
    return isRecord(entry) && isRecord(entry.receipt) && entry.receipt.source === localSource;
}

/** Whether an expense, draft, split, merge, or search snapshot still holds this local URL. */
function isOnlyCopy(localSource: string): boolean {
    const mergeDrafts = Object.values(mergeTransactions ?? {});
    const lists: unknown[][] = [
        ...Object.values(transactionCollections).map((collection) => valuesOf(collection)),
        mergeDrafts,
        ...mergeDrafts.map((merge) => merge?.eligibleTransactions ?? []),
        ...Object.values(snapshots ?? {}).map((snapshot) => valuesOf(snapshot?.data)),
    ];
    return lists.some((entries) => entries.some((entry) => hasLocalReceipt(entry, localSource)));
}

/** Whether the upload response carries the server's own receipt or attachment copy. */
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

/** Frees uploaded web object URLs once the server's data has landed in Onyx. */
function releaseUploadedFiles({data = {}}: AnyRequest, response: Response<OnyxKey>) {
    const files = Object.values(data).filter((value) => value instanceof File);
    if (files.length === 0 || !hasServerCopy(data, response.onyxData)) {
        return;
    }
    getCurrentFlushPromise()
        .then(() => {
            for (const {uri, source} of files) {
                for (const localSource of new Set([uri, source])) {
                    if (localSource && !isOnlyCopy(localSource)) {
                        ReceiptStorage.markUploaded(localSource);
                    }
                }
            }
        })
        // Server data was not applied, so screens still need the local copy.
        .catch(() => {});
}

export default releaseUploadedFiles;
