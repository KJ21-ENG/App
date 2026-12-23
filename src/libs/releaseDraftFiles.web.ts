/**
 * Frees the web object URLs of files picked for an expense draft, such as its receipt and odometer photos, when the draft drops them
 * and nothing else uses them. An object URL keeps the whole file in memory until the tab is closed.
 */
import ONYXKEYS from '@src/ONYXKEYS';

import Onyx from 'react-native-onyx';

import {isRecord} from './ObjectUtils';

/** A submitted expense can reach Onyx after its draft is gone: the write waits up to 3s for GPS and 5s for the screen transition. */
const RELEASE_DELAY_MS = 15000;

/** Everything that can still use a file after a draft drops it. Read only when a file is about to be freed. */
const expenses: Record<string, unknown> = {};
let searchSnapshots: unknown;
let draftUrls = new Set<string>();

function getValues(value: unknown): unknown[] {
    return isRecord(value) ? Object.values(value) : [];
}

function findObjectUrls(value: unknown): string[] {
    if (typeof value === 'string') {
        return value.startsWith('blob:') ? [value] : [];
    }
    return typeof value === 'object' && value !== null ? Object.values(value).flatMap(findObjectUrls) : [];
}

/** Every file of an expense is named in its receipt (file, thumbnail, pages), its comment (odometer photos) or a failed upload's error. */
function getFileUrls(transactions: unknown[]): Set<string> {
    return new Set(transactions.flatMap((transaction) => (isRecord(transaction) ? findObjectUrls([transaction.receipt, transaction.comment, transaction.errors]) : [])));
}

function releaseIfUnused(urls: string[]) {
    const searchResults = getValues(searchSnapshots).flatMap((snapshot) => (isRecord(snapshot) ? getValues(snapshot.data) : []));
    const usedUrls = getFileUrls([...Object.values(expenses).flatMap(getValues), ...searchResults]);

    const shownUrls: string[] = [];
    for (const url of urls) {
        if (usedUrls.has(url)) {
            continue;
        }
        if (document.querySelector(`[src="${url}"]`)) {
            shownUrls.push(url);
            continue;
        }
        URL.revokeObjectURL(url);
    }
    releaseLater(shownUrls);
}

function releaseLater(urls: string[]) {
    if (urls.length === 0) {
        return;
    }
    setTimeout(() => releaseIfUnused(urls), RELEASE_DELAY_MS);
}

function releaseDraftFiles() {
    // We use `connectWithoutView` because these are only used to free memory and never render anything.
    Onyx.connectWithoutView({key: ONYXKEYS.COLLECTION.TRANSACTION, callback: (value) => (expenses.transactions = value)});
    Onyx.connectWithoutView({key: ONYXKEYS.COLLECTION.TRANSACTION_BACKUP, callback: (value) => (expenses.backups = value)});
    Onyx.connectWithoutView({key: ONYXKEYS.COLLECTION.SPLIT_TRANSACTION_DRAFT, callback: (value) => (expenses.splits = value)});
    Onyx.connectWithoutView({key: ONYXKEYS.COLLECTION.MERGE_TRANSACTION, callback: (value) => (expenses.merges = value)});
    Onyx.connectWithoutView({key: ONYXKEYS.COLLECTION.SNAPSHOT, callback: (value) => (searchSnapshots = value)});
    Onyx.connectWithoutView({
        key: ONYXKEYS.COLLECTION.TRANSACTION_DRAFT,
        callback: (drafts) => {
            expenses.drafts = drafts;
            const previousUrls = draftUrls;
            draftUrls = getFileUrls(getValues(drafts));
            releaseLater([...previousUrls].filter((url) => !draftUrls.has(url)));
        },
    });
}

export default releaseDraftFiles;
