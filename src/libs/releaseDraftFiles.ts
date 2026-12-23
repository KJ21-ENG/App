/**
 * Frees the web object URLs of files picked for an expense draft, such as its receipt and odometer photos, when the draft drops them
 * and nothing else uses them. An object URL keeps the whole file in memory until the tab is closed.
 */
import ONYXKEYS from '@src/ONYXKEYS';

import Onyx from 'react-native-onyx';

import {isRecord} from './ObjectUtils';

/** A submitted expense can reach Onyx after its draft is gone: the write waits up to 3s for GPS and 5s for the screen transition. */
const RELEASE_DELAY_MS = 15000;

let draftUrls = new Set<string>();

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

async function releaseIfUnused(urls: string[]) {
    const [transactions, drafts, backups, splits, merges, snapshots] = await Promise.all([
        Onyx.get(ONYXKEYS.COLLECTION.TRANSACTION),
        Onyx.get(ONYXKEYS.COLLECTION.TRANSACTION_DRAFT),
        Onyx.get(ONYXKEYS.COLLECTION.TRANSACTION_BACKUP),
        Onyx.get(ONYXKEYS.COLLECTION.SPLIT_TRANSACTION_DRAFT),
        Onyx.get(ONYXKEYS.COLLECTION.MERGE_TRANSACTION),
        Onyx.get(ONYXKEYS.COLLECTION.SNAPSHOT),
    ]);
    const searchResults = Object.values(snapshots ?? {}).map((snapshot) => snapshot?.data);
    const usedUrls = getFileUrls([transactions, drafts, backups, splits, merges, ...searchResults].flatMap((collection): unknown[] => Object.values(collection ?? {})));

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
    // We use `connectWithoutView` because this only frees memory and never renders anything.
    Onyx.connectWithoutView({
        key: ONYXKEYS.COLLECTION.TRANSACTION_DRAFT,
        callback: (drafts) => {
            const previousUrls = draftUrls;
            draftUrls = getFileUrls(Object.values(drafts ?? {}));
            releaseLater([...previousUrls].filter((url) => !draftUrls.has(url)));
        },
    });
}

export default releaseDraftFiles;
