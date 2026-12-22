import ONYXKEYS from '@src/ONYXKEYS';
import type {AnyRequest} from '@src/types/onyx/Request';
import type Response from '@src/types/onyx/Response';

import type {OnyxKey} from 'react-native-onyx';

import {getCurrentFlushPromise} from './actions/QueuedOnyxUpdates';
import {isRecord} from './ObjectUtils';
import ReceiptStorage from './ReceiptStorage';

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
                ReceiptStorage.markUploaded(localSource);
            }
        })
        // The server's data was not applied, so the screens still need the local copy.
        .catch(() => {});
}

export default releaseUploadedFiles;
