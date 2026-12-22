import {clear as clearPersistedRequests, save as savePersistedRequest} from '@libs/actions/PersistedRequests';
import * as QueuedOnyxUpdates from '@libs/actions/QueuedOnyxUpdates';
import {WRITE_COMMANDS} from '@libs/API/types';
import DateUtils from '@libs/DateUtils';
import * as SequentialQueue from '@libs/Network/SequentialQueue';
import * as NetworkState from '@libs/NetworkState';
import readOnceOnyxValue from '@libs/readOnceOnyxValue';
import ReceiptStorage from '@libs/ReceiptStorage';
import releaseUploadedFiles from '@libs/releaseUploadedFiles';
import * as RequestModule from '@libs/Request';

import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';
import type {Transaction} from '@src/types/onyx';
import type {AnyRequest} from '@src/types/onyx/Request';
import type Response from '@src/types/onyx/Response';

import type {OnyxKey} from 'react-native-onyx';

import Onyx from 'react-native-onyx';

import waitForBatchedUpdates from '../../utils/waitForBatchedUpdates';

const FOLDER = '/var/mobile/Containers/Data/Application/AAAA-1111/Documents/Receipts-Upload';
const OLD_CONTAINER_FOLDER = '/var/mobile/Containers/Data/Application/OLD-UUID/Documents/Receipts-Upload';
const REMOTE_URL = 'https://www.expensify.com/receipts/w_remote.jpg';
const NOW_MS = Date.parse('2026-12-22T00:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const OLD_INSERTED = DateUtils.getDBTime(NOW_MS - 35 * DAY_MS);
const YOUNG_INSERTED = DateUtils.getDBTime(NOW_MS - 20 * DAY_MS);

const mockExists = jest.fn<Promise<boolean>, [string]>();
const mockUnlink = jest.fn<Promise<void>, [string]>();
const mockReadDir = jest.fn<Promise<Array<{name: string}>>, [string]>();

const actualDurableFolder: {toDurableName: (storedPath: string) => string | undefined} = jest.requireActual('@libs/ReceiptStorage/durableFolder');
const mockToDurableName = jest.fn((storedPath: string) => actualDurableFolder.toDurableName(storedPath));

jest.mock('react-native-fs', () => ({
    exists: (path: string) => mockExists(path),
    moveFile: jest.fn(() => Promise.resolve()),
    mkdir: jest.fn(() => Promise.resolve()),
    unlink: (path: string) => mockUnlink(path),
    readDir: (path: string) => mockReadDir(path),
    writeFile: jest.fn(() => Promise.resolve()),
}));

jest.mock('@libs/getReceiptsUploadFolderPath', () => ({
    __esModule: true,
    default: () => FOLDER,
}));

jest.mock('@libs/ReceiptStorage/durableFolder', () => ({
    __esModule: true,
    ...jest.requireActual<Record<string, unknown>>('@libs/ReceiptStorage/durableFolder'),
    toDurableName: (storedPath: string) => mockToDurableName(storedPath),
}));

jest.mock('@libs/ActiveClientManager', () => ({
    isClientTheLeader: jest.fn(() => true),
    isReady: jest.fn(() => Promise.resolve()),
    init: jest.fn(),
    getLogTab: jest.fn(),
}));

jest.mock('@libs/ReceiptStorage', () => jest.requireActual<Record<string, unknown>>('@libs/ReceiptStorage/index.native.ts'));

function uriFor(name: string): string {
    return `file://${FOLDER}/${name}`;
}

function oldUuidUriFor(name: string): string {
    return `file://${OLD_CONTAINER_FOLDER}/${name}`;
}

function makeTransaction(transactionID: string, overrides: Partial<Transaction> = {}): Transaction {
    return {
        transactionID,
        reportID: 'report_1',
        amount: 1200,
        currency: 'USD',
        merchant: 'Coffee Shop',
        created: '2026-11-01',
        inserted: OLD_INSERTED,
        comment: {},
        ...overrides,
    };
}

const flushMicrotasks = async () => {
    await new Promise<void>((resolve) => {
        setImmediate(resolve);
    });
    await Promise.resolve();
};

async function runStartupSweep() {
    const originalRequestIdleCallback = global.requestIdleCallback;
    global.requestIdleCallback = (callback: IdleRequestCallback) => {
        callback({didTimeout: false, timeRemaining: () => 50});
        return 0;
    };
    try {
        await ReceiptStorage.sweepLeftovers();
    } finally {
        global.requestIdleCallback = originalRequestIdleCallback;
    }
}

describe('ReceiptStorage native ownership cleanup', () => {
    let markUploadedSpy: jest.SpyInstance<void, [source: string]>;

    beforeAll(() => {
        Onyx.init({keys: ONYXKEYS});
    });

    beforeEach(async () => {
        jest.clearAllMocks();
        jest.spyOn(Date, 'now').mockReturnValue(NOW_MS);
        markUploadedSpy = jest.spyOn(ReceiptStorage, 'markUploaded');
        mockExists.mockResolvedValue(true);
        mockUnlink.mockResolvedValue(undefined);
        mockReadDir.mockResolvedValue([]);
        NetworkState.setForceOffline(false);
        SequentialQueue.resetQueue();
        await Onyx.clear();
        await clearPersistedRequests();
        await SequentialQueue.clearQueueFlushedData();
        await QueuedOnyxUpdates.flushQueue();
        await Onyx.set(ONYXKEYS.HAS_LOADED_APP, true);
        await waitForBatchedUpdates();
    });

    afterEach(() => {
        jest.restoreAllMocks();
        SequentialQueue.resetQueue();
        NetworkState.setForceOffline(false);
    });

    describe('releaseUploadedFiles', () => {
        it('extracts native plain file objects and web File instances where instanceof File differs', async () => {
            const additionalFileKey = 'file_1';
            const webBlobUrl = 'blob:https://new.expensify.com/native-compat-web-file';
            const webFile = Object.assign(new File(['receipt-bytes'], 'web.jpg', {type: 'image/jpeg'}), {uri: webBlobUrl});

            releaseUploadedFiles(
                {
                    command: WRITE_COMMANDS.ADD_ATTACHMENT,
                    data: {
                        reportActionID: 'action1',
                        file: {uri: uriFor('photo_1.jpg'), name: 'photo.jpg', type: 'image/jpeg'},
                        [additionalFileKey]: {uri: uriFor('photo_2.jpg'), source: uriFor('photo_2.jpg')},
                        webCopy: webFile,
                        bundled: {source: 42},
                    },
                } as AnyRequest,
                {
                    onyxData: [{onyxMethod: Onyx.METHOD.MERGE, key: `${ONYXKEYS.COLLECTION.REPORT_ACTIONS}r1`, value: {action1: {reportActionID: 'action1'}}}],
                },
            );

            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect(markUploadedSpy).toHaveBeenCalledTimes(3);
            expect(markUploadedSpy).toHaveBeenCalledWith(uriFor('photo_1.jpg'));
            expect(markUploadedSpy).toHaveBeenCalledWith(uriFor('photo_2.jpg'));
            expect(markUploadedSpy).toHaveBeenCalledWith(webBlobUrl);
            expect(mockUnlink).toHaveBeenCalledWith(`${FOLDER}/photo_1.jpg`);
            expect(mockUnlink).toHaveBeenCalledWith(`${FOLDER}/photo_2.jpg`);
            expect(mockUnlink).toHaveBeenCalledTimes(2);
        });

        it('skips release when HTTP 200 has no server receipt copy or when flushing Onyx updates fails', async () => {
            releaseUploadedFiles(
                {
                    command: WRITE_COMMANDS.REQUEST_MONEY,
                    data: {transactionID: 'tx_1', receipt: {source: uriFor('no_server_copy.jpg')}},
                } as AnyRequest,
                {onyxData: []},
            );

            const flushFailResponse: Response<OnyxKey> = {
                onyxData: [{onyxMethod: Onyx.METHOD.MERGE, key: `${ONYXKEYS.COLLECTION.TRANSACTION}tx_2`, value: {receipt: {source: REMOTE_URL}}}],
            };
            await QueuedOnyxUpdates.queueOnyxUpdates(flushFailResponse.onyxData ?? []);
            const updateSpy = jest.spyOn(Onyx, 'update').mockRejectedValueOnce(new Error('flush failed'));

            releaseUploadedFiles(
                {
                    command: WRITE_COMMANDS.REQUEST_MONEY,
                    data: {transactionID: 'tx_2', receipt: {source: uriFor('flush_failed.jpg')}},
                } as AnyRequest,
                flushFailResponse,
            );

            await expect(QueuedOnyxUpdates.flushQueue()).rejects.toThrow('flush failed');
            updateSpy.mockRestore();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect(markUploadedSpy).not.toHaveBeenCalled();
            expect(mockUnlink).not.toHaveBeenCalled();
        });
    });

    describe('end-to-end SequentialQueue same-flush rollback (3b) and tracked-expense draft (3c)', () => {
        it('keeps the first manual receipt on disk when ReplaceReceipt returns 402 and restores it in the same flush (3b, same path)', async () => {
            const firstUri = uriFor('first_manual_same.jpg');
            const secondUri = uriFor('second_replace_same.jpg');
            const transactionID = 'txReplaceRollbackSame';
            const transactionKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${transactionID}`;

            await Onyx.set(
                transactionKey,
                makeTransaction(transactionID, {
                    receipt: {source: secondUri, localSource: null, filename: 'second.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
                }),
            );
            await waitForBatchedUpdates();

            let callCount = 0;
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                callCount += 1;
                if (callCount === 1) {
                    const firstResponse: Response<OnyxKey> = {
                        jsonCode: CONST.JSON_CODE.SUCCESS,
                        onyxData: [{onyxMethod: Onyx.METHOD.MERGE, key: transactionKey, value: {receipt: {source: REMOTE_URL, filename: 'first.jpg'}}}],
                    };
                    await QueuedOnyxUpdates.queueOnyxUpdates(firstResponse.onyxData ?? []);
                    return firstResponse;
                }
                await QueuedOnyxUpdates.queueOnyxUpdates([
                    {
                        onyxMethod: Onyx.METHOD.MERGE,
                        key: transactionKey,
                        value: {
                            receipt: {source: firstUri, filename: 'first.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
                            errors: {
                                replaceError: {error: CONST.IOU.RECEIPT_ERROR, source: secondUri, filename: 'second.jpg'},
                            },
                        },
                    },
                ]);
                return {jsonCode: 402};
            });

            SequentialQueue.pause();
            await SequentialQueue.push({
                command: WRITE_COMMANDS.REQUEST_MONEY,
                data: {transactionID, receipt: {uri: firstUri, name: 'first.jpg', type: 'image/jpeg'}},
            });
            await SequentialQueue.push({
                command: WRITE_COMMANDS.REPLACE_RECEIPT,
                data: {transactionID, receipt: {uri: secondUri, name: 'second.jpg', type: 'image/jpeg'}},
            });
            SequentialQueue.unpause();

            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect((await readOnceOnyxValue(transactionKey))?.receipt?.source).toBe(firstUri);
            expect(markUploadedSpy).not.toHaveBeenCalledWith(firstUri);
            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('keeps the first manual receipt inside native markUploaded even across a container UUID move in the same flush (3b, cross-UUID)', async () => {
            const currentFirstUri = uriFor('first_manual_moved.jpg');
            const oldUuidFirstUri = oldUuidUriFor('first_manual_moved.jpg');
            const secondUri = uriFor('second_replace_moved.jpg');
            const transactionID = 'txReplaceRollbackMoved';
            const transactionKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${transactionID}`;

            await Onyx.set(
                transactionKey,
                makeTransaction(transactionID, {
                    receipt: {source: secondUri, localSource: null, filename: 'second.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
                }),
            );
            await waitForBatchedUpdates();

            let callCount = 0;
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                callCount += 1;
                if (callCount === 1) {
                    const firstResponse: Response<OnyxKey> = {
                        jsonCode: CONST.JSON_CODE.SUCCESS,
                        onyxData: [{onyxMethod: Onyx.METHOD.MERGE, key: transactionKey, value: {receipt: {source: REMOTE_URL, filename: 'first.jpg'}}}],
                    };
                    await QueuedOnyxUpdates.queueOnyxUpdates(firstResponse.onyxData ?? []);
                    return firstResponse;
                }
                await QueuedOnyxUpdates.queueOnyxUpdates([
                    {
                        onyxMethod: Onyx.METHOD.MERGE,
                        key: transactionKey,
                        value: {
                            receipt: {source: oldUuidFirstUri, filename: 'first.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
                            errors: {
                                replaceError: {error: CONST.IOU.RECEIPT_ERROR, source: secondUri, filename: 'second.jpg'},
                            },
                        },
                    },
                ]);
                return {jsonCode: 402};
            });

            SequentialQueue.pause();
            await SequentialQueue.push({
                command: WRITE_COMMANDS.REQUEST_MONEY,
                data: {transactionID, receipt: {uri: currentFirstUri, name: 'first.jpg', type: 'image/jpeg'}},
            });
            await SequentialQueue.push({
                command: WRITE_COMMANDS.REPLACE_RECEIPT,
                data: {transactionID, receipt: {uri: secondUri, name: 'second.jpg', type: 'image/jpeg'}},
            });
            SequentialQueue.unpause();

            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            // Exact-string isOnlyCopy misses across an iOS container UUID move, so native markUploaded runs and still protects the file.
            expect((await readOnceOnyxValue(transactionKey))?.receipt?.source).toBe(oldUuidFirstUri);
            expect(markUploadedSpy).toHaveBeenCalledWith(currentFirstUri);
            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('keeps the file on disk when Submit/Categorize/Share copied receipt.source to transactionsDraft before TrackExpense finished (3c, same path)', async () => {
            const localUri = uriFor('tracked_draft_same.jpg');
            const transactionID = 'txTrackedDraftSame';
            const transactionKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${transactionID}`;
            const draftKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION_DRAFT}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION_DRAFT}${transactionID}`;
            const trackedTransaction = makeTransaction(transactionID, {
                receipt: {source: localUri, localSource: null, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
            });

            await Onyx.set(transactionKey, trackedTransaction);
            await Onyx.set(draftKey, trackedTransaction);
            await waitForBatchedUpdates();

            const response: Response<OnyxKey> = {
                jsonCode: CONST.JSON_CODE.SUCCESS,
                onyxData: [{onyxMethod: Onyx.METHOD.MERGE, key: transactionKey, value: {receipt: {source: REMOTE_URL, filename: 'receipt.jpg'}}}],
            };
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);
                return response;
            });

            await SequentialQueue.push({
                command: WRITE_COMMANDS.TRACK_EXPENSE,
                data: {transactionID, receipt: {uri: localUri, name: 'receipt.jpg', type: 'image/jpeg'}},
            });
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect((await readOnceOnyxValue(transactionKey))?.receipt?.source).toBe(REMOTE_URL);
            expect((await readOnceOnyxValue(draftKey))?.receipt?.source).toBe(localUri);
            expect(markUploadedSpy).not.toHaveBeenCalledWith(localUri);
            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('keeps the file inside native markUploaded when transactionsDraft references the receipt under an older container UUID (3c, cross-UUID)', async () => {
            const currentUri = uriFor('tracked_draft_moved.jpg');
            const oldUuidUri = oldUuidUriFor('tracked_draft_moved.jpg');
            const transactionID = 'txTrackedDraftMoved';
            const transactionKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${transactionID}`;
            const draftKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION_DRAFT}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION_DRAFT}${transactionID}`;

            await Onyx.set(
                transactionKey,
                makeTransaction(transactionID, {
                    receipt: {source: currentUri, localSource: null, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
                }),
            );
            await Onyx.set(
                draftKey,
                makeTransaction(transactionID, {
                    receipt: {source: oldUuidUri, localSource: null, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
                }),
            );
            await waitForBatchedUpdates();

            const response: Response<OnyxKey> = {
                jsonCode: CONST.JSON_CODE.SUCCESS,
                onyxData: [{onyxMethod: Onyx.METHOD.MERGE, key: transactionKey, value: {receipt: {source: REMOTE_URL, filename: 'receipt.jpg'}}}],
            };
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);
                return response;
            });

            await SequentialQueue.push({
                command: WRITE_COMMANDS.TRACK_EXPENSE,
                data: {transactionID, receipt: {uri: currentUri, name: 'receipt.jpg', type: 'image/jpeg'}},
            });
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect((await readOnceOnyxValue(transactionKey))?.receipt?.source).toBe(REMOTE_URL);
            expect((await readOnceOnyxValue(draftKey))?.receipt?.source).toBe(oldUuidUri);
            expect(markUploadedSpy).toHaveBeenCalledWith(currentUri);
            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('keeps the file on disk while mergeTransaction.receipt names it (same path and cross-UUID)', async () => {
            const sameUri = uriFor('merge_receipt_same.jpg');
            const currentMovedUri = uriFor('merge_receipt_moved.jpg');
            const oldMovedUri = oldUuidUriFor('merge_receipt_moved.jpg');
            const sameSourceID = 'txMergeNativeSame';
            const movedSourceID = 'txMergeNativeMoved';
            const sameSourceKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${sameSourceID}`;
            const movedSourceKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${movedSourceID}`;
            const sameMergeKey: `${typeof ONYXKEYS.COLLECTION.MERGE_TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.MERGE_TRANSACTION}targetSame`;
            const movedMergeKey: `${typeof ONYXKEYS.COLLECTION.MERGE_TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.MERGE_TRANSACTION}targetMoved`;

            await Onyx.set(sameSourceKey, makeTransaction(sameSourceID, {receipt: {source: sameUri, localSource: null, filename: 'a.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN}}));
            await Onyx.set(movedSourceKey, makeTransaction(movedSourceID, {receipt: {source: currentMovedUri, localSource: null, filename: 'b.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN}}));
            await Onyx.merge(sameMergeKey, {
                targetTransactionID: 'targetSame',
                sourceTransactionID: sameSourceID,
                receipt: {source: sameUri, localSource: null, filename: 'a.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
            });
            await Onyx.merge(movedMergeKey, {
                targetTransactionID: 'targetMoved',
                sourceTransactionID: movedSourceID,
                receipt: {source: oldMovedUri, localSource: null, filename: 'b.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
            });
            await waitForBatchedUpdates();

            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async (request) => {
                const txID = typeof request.data?.transactionID === 'string' ? request.data.transactionID : undefined;
                if (!txID) {
                    return {jsonCode: 400};
                }
                const response: Response<OnyxKey> = {
                    jsonCode: CONST.JSON_CODE.SUCCESS,
                    onyxData: [{onyxMethod: Onyx.METHOD.MERGE, key: `${ONYXKEYS.COLLECTION.TRANSACTION}${txID}`, value: {receipt: {source: REMOTE_URL, filename: 'r.jpg'}}}],
                };
                await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);
                return response;
            });

            await SequentialQueue.push({command: WRITE_COMMANDS.REQUEST_MONEY, data: {transactionID: sameSourceID, receipt: {uri: sameUri, name: 'a.jpg', type: 'image/jpeg'}}});
            await SequentialQueue.push({command: WRITE_COMMANDS.REQUEST_MONEY, data: {transactionID: movedSourceID, receipt: {uri: currentMovedUri, name: 'b.jpg', type: 'image/jpeg'}}});
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect(markUploadedSpy).not.toHaveBeenCalledWith(sameUri);
            expect(markUploadedSpy).toHaveBeenCalledWith(currentMovedUri);
            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('keeps the file on disk while mergeTransaction.eligibleTransactions names it (same path and cross-UUID)', async () => {
            const sameUri = uriFor('merge_list_same.jpg');
            const currentMovedUri = uriFor('merge_list_moved.jpg');
            const oldMovedUri = oldUuidUriFor('merge_list_moved.jpg');
            const sameSourceID = 'txMergeListSame';
            const movedSourceID = 'txMergeListMoved';
            const sameSourceKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${sameSourceID}`;
            const movedSourceKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${movedSourceID}`;
            const mergeKey: `${typeof ONYXKEYS.COLLECTION.MERGE_TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.MERGE_TRANSACTION}targetList`;

            const sameCandidate = makeTransaction(sameSourceID, {receipt: {source: sameUri, localSource: null, filename: 'a.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN}});
            const movedCandidate = makeTransaction(movedSourceID, {receipt: {source: oldMovedUri, localSource: null, filename: 'b.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN}});
            await Onyx.set(sameSourceKey, sameCandidate);
            await Onyx.set(movedSourceKey, makeTransaction(movedSourceID, {receipt: {source: currentMovedUri, localSource: null, filename: 'b.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN}}));
            await Onyx.merge(mergeKey, {
                targetTransactionID: 'targetList',
                eligibleTransactions: [sameCandidate, movedCandidate],
            });
            await waitForBatchedUpdates();

            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async (request) => {
                const txID = typeof request.data?.transactionID === 'string' ? request.data.transactionID : undefined;
                if (!txID) {
                    return {jsonCode: 400};
                }
                const response: Response<OnyxKey> = {
                    jsonCode: CONST.JSON_CODE.SUCCESS,
                    onyxData: [{onyxMethod: Onyx.METHOD.MERGE, key: `${ONYXKEYS.COLLECTION.TRANSACTION}${txID}`, value: {receipt: {source: REMOTE_URL, filename: 'r.jpg'}}}],
                };
                await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);
                return response;
            });

            await SequentialQueue.push({command: WRITE_COMMANDS.REQUEST_MONEY, data: {transactionID: sameSourceID, receipt: {uri: sameUri, name: 'a.jpg', type: 'image/jpeg'}}});
            await SequentialQueue.push({command: WRITE_COMMANDS.REQUEST_MONEY, data: {transactionID: movedSourceID, receipt: {uri: currentMovedUri, name: 'b.jpg', type: 'image/jpeg'}}});
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect(markUploadedSpy).not.toHaveBeenCalledWith(sameUri);
            expect(markUploadedSpy).toHaveBeenCalledWith(currentMovedUri);
            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('keeps the file on disk while splitTransactionDraft names it (same path and cross-UUID)', async () => {
            const sameUri = uriFor('split_draft_same.jpg');
            const currentMovedUri = uriFor('split_draft_moved.jpg');
            const oldMovedUri = oldUuidUriFor('split_draft_moved.jpg');
            const sameID = 'txSplitNativeSame';
            const movedID = 'txSplitNativeMoved';
            const sameKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${sameID}`;
            const movedKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${movedID}`;
            const sameSplitKey: `${typeof ONYXKEYS.COLLECTION.SPLIT_TRANSACTION_DRAFT}${string}` = `${ONYXKEYS.COLLECTION.SPLIT_TRANSACTION_DRAFT}${sameID}`;
            const movedSplitKey: `${typeof ONYXKEYS.COLLECTION.SPLIT_TRANSACTION_DRAFT}${string}` = `${ONYXKEYS.COLLECTION.SPLIT_TRANSACTION_DRAFT}${movedID}`;

            const sameSplitTx = makeTransaction(sameID, {receipt: {source: sameUri, filename: 'a.jpg', state: CONST.IOU.RECEIPT_STATE.SCAN_READY}});
            await Onyx.set(sameKey, sameSplitTx);
            await Onyx.set(sameSplitKey, sameSplitTx);
            await Onyx.set(movedKey, makeTransaction(movedID, {receipt: {source: currentMovedUri, filename: 'b.jpg', state: CONST.IOU.RECEIPT_STATE.SCAN_READY}}));
            await Onyx.set(movedSplitKey, makeTransaction(movedID, {receipt: {source: oldMovedUri, filename: 'b.jpg', state: CONST.IOU.RECEIPT_STATE.SCAN_READY}}));
            await waitForBatchedUpdates();

            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async (request) => {
                const txID = typeof request.data?.transactionID === 'string' ? request.data.transactionID : undefined;
                if (!txID) {
                    return {jsonCode: 400};
                }
                const response: Response<OnyxKey> = {
                    jsonCode: CONST.JSON_CODE.SUCCESS,
                    onyxData: [{onyxMethod: Onyx.METHOD.MERGE, key: `${ONYXKEYS.COLLECTION.TRANSACTION}${txID}`, value: {receipt: {source: REMOTE_URL, filename: 'r.jpg'}}}],
                };
                await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);
                return response;
            });

            await SequentialQueue.push({command: WRITE_COMMANDS.START_SPLIT_BILL, data: {transactionID: sameID, receipt: {uri: sameUri, name: 'a.jpg', type: 'image/jpeg'}}});
            await SequentialQueue.push({command: WRITE_COMMANDS.START_SPLIT_BILL, data: {transactionID: movedID, receipt: {uri: currentMovedUri, name: 'b.jpg', type: 'image/jpeg'}}});
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect(markUploadedSpy).not.toHaveBeenCalledWith(sameUri);
            expect(markUploadedSpy).toHaveBeenCalledWith(currentMovedUri);
            expect(mockUnlink).not.toHaveBeenCalled();
        });
    });

    describe('markUploaded', () => {
        it('discards a synced chat attachment, manual receipt, split, or replaced receipt with no localSource', async () => {
            await Onyx.set(
                `${ONYXKEYS.COLLECTION.TRANSACTION}tx_split`,
                makeTransaction('tx_split', {
                    receipt: {source: REMOTE_URL, localSource: null},
                }),
            );
            await waitForBatchedUpdates();

            ReceiptStorage.markUploaded(uriFor('chat_1.jpg'));
            ReceiptStorage.markUploaded(uriFor('split_1.jpg'));
            await waitForBatchedUpdates();

            expect(mockUnlink).toHaveBeenCalledWith(`${FOLDER}/chat_1.jpg`);
            expect(mockUnlink).toHaveBeenCalledWith(`${FOLDER}/split_1.jpg`);
        });

        it('keeps a scan receipt whose transaction preserves localSource', async () => {
            await Onyx.set(
                `${ONYXKEYS.COLLECTION.TRANSACTION}tx_scan`,
                makeTransaction('tx_scan', {
                    receipt: {source: REMOTE_URL, localSource: uriFor('scan_1.jpg')},
                }),
            );
            await waitForBatchedUpdates();

            ReceiptStorage.markUploaded(uriFor('scan_1.jpg'));
            await waitForBatchedUpdates();

            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('keeps a file shared by another queued or ongoing request until the last one finishes', async () => {
            const shared = uriFor('shared_1.jpg');
            await savePersistedRequest({command: WRITE_COMMANDS.CATEGORIZE_TRACKED_EXPENSE, data: {receipt: {source: shared}}} as AnyRequest);
            await waitForBatchedUpdates();

            ReceiptStorage.markUploaded(shared);
            await waitForBatchedUpdates();
            expect(mockUnlink).not.toHaveBeenCalled();

            await clearPersistedRequests();
            await waitForBatchedUpdates();
            ReceiptStorage.markUploaded(shared);
            await waitForBatchedUpdates();
            expect(mockUnlink).toHaveBeenCalledWith(`${FOLDER}/shared_1.jpg`);
        });

        it('keeps a file when HTTP 200 leaves a ReceiptError or a local receipt.source on the transaction', async () => {
            await Onyx.mergeCollection(ONYXKEYS.COLLECTION.TRANSACTION, {
                [`${ONYXKEYS.COLLECTION.TRANSACTION}tx_err`]: makeTransaction('tx_err', {
                    receipt: {source: REMOTE_URL},
                    errors: {
                        error1: {error: CONST.IOU.RECEIPT_ERROR, source: uriFor('failed_retry.jpg'), filename: 'failed_retry.jpg'},
                    },
                }),
                [`${ONYXKEYS.COLLECTION.TRANSACTION}tx_local`]: makeTransaction('tx_local', {
                    receipt: {source: uriFor('still_local.jpg')},
                }),
            });
            await waitForBatchedUpdates();

            ReceiptStorage.markUploaded(uriFor('failed_retry.jpg'));
            ReceiptStorage.markUploaded(uriFor('still_local.jpg'));
            await waitForBatchedUpdates();

            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('keeps files referenced by a single-page or multi-page receipt draft', async () => {
            await Onyx.mergeCollection(ONYXKEYS.COLLECTION.TRANSACTION_DRAFT, {
                [`${ONYXKEYS.COLLECTION.TRANSACTION_DRAFT}draft_1`]: makeTransaction('draft_1', {
                    receipt: {source: uriFor('draft_single.jpg')},
                }),
                [`${ONYXKEYS.COLLECTION.TRANSACTION_DRAFT}draft_multi`]: makeTransaction('draft_multi', {
                    receipt: {
                        source: uriFor('page_1.jpg'),
                        pages: [
                            {source: uriFor('page_1.jpg'), filename: 'page_1.jpg', type: 'image/jpeg'},
                            {source: uriFor('page_2.jpg'), filename: 'page_2.jpg', type: 'image/jpeg'},
                        ],
                    },
                }),
            });
            await waitForBatchedUpdates();

            ReceiptStorage.markUploaded(uriFor('draft_single.jpg'));
            ReceiptStorage.markUploaded(uriFor('page_2.jpg'));
            await waitForBatchedUpdates();

            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('keeps everything when the Onyx store is not loaded yet or the path is outside Receipts-Upload', async () => {
            await Onyx.set(ONYXKEYS.HAS_LOADED_APP, false);
            await waitForBatchedUpdates();

            ReceiptStorage.markUploaded(uriFor('unloaded.jpg'));
            await Onyx.set(ONYXKEYS.HAS_LOADED_APP, true);
            await waitForBatchedUpdates();
            ReceiptStorage.markUploaded('file:///var/mobile/Caches/other.jpg');
            await waitForBatchedUpdates();

            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('swallows unlink failures without throwing', async () => {
            mockUnlink.mockRejectedValueOnce(new Error('EACCES'));

            expect(() => ReceiptStorage.markUploaded(uriFor('locked.jpg'))).not.toThrow();
            await waitForBatchedUpdates();

            expect(mockUnlink).toHaveBeenCalledWith(`${FOLDER}/locked.jpg`);
        });
    });

    describe('sweepLeftovers startup pass for expired scan localSource copies', () => {
        it('clears localSource in Onyx before unlinking a synced scan receipt inserted more than 30 days ago, without listing the receipts folder', async () => {
            const events: string[] = [];
            let resolveMerge: () => void = () => {};
            const mergeDeferred = new Promise<void>((resolve) => {
                resolveMerge = resolve;
            });

            await Onyx.set(
                `${ONYXKEYS.COLLECTION.TRANSACTION}tx_old`,
                makeTransaction('tx_old', {
                    inserted: OLD_INSERTED,
                    receipt: {source: REMOTE_URL, localSource: uriFor('old_scan.jpg')},
                }),
            );
            await waitForBatchedUpdates();

            const mergeSpy = jest.spyOn(Onyx, 'mergeCollection').mockImplementationOnce(async () => {
                events.push('mergeStart');
                await mergeDeferred;
                events.push('mergeEnd');
            });
            mockUnlink.mockImplementationOnce(async () => {
                events.push('unlink');
            });

            const sweepPromise = runStartupSweep();
            await waitForBatchedUpdates();

            expect(mergeSpy).toHaveBeenCalledWith(ONYXKEYS.COLLECTION.TRANSACTION, {
                [`${ONYXKEYS.COLLECTION.TRANSACTION}tx_old`]: {receipt: {localSource: null}},
            });
            expect(events).toEqual(['mergeStart']);
            expect(mockUnlink).not.toHaveBeenCalled();

            resolveMerge();
            await sweepPromise;

            expect(events).toEqual(['mergeStart', 'mergeEnd', 'unlink']);
            expect(mockUnlink).toHaveBeenCalledWith(`${FOLDER}/old_scan.jpg`);
            expect(mockReadDir).not.toHaveBeenCalledWith(FOLDER);
        });

        it('uses inserted time rather than expense created date, and keeps receipts missing inserted', async () => {
            await Onyx.mergeCollection(ONYXKEYS.COLLECTION.TRANSACTION, {
                [`${ONYXKEYS.COLLECTION.TRANSACTION}tx_backdated`]: makeTransaction('tx_backdated', {
                    created: '2026-09-01',
                    inserted: YOUNG_INSERTED,
                    receipt: {source: REMOTE_URL, localSource: uriFor('backdated_paper.jpg')},
                }),
                [`${ONYXKEYS.COLLECTION.TRANSACTION}tx_no_inserted`]: makeTransaction('tx_no_inserted', {
                    created: '2026-09-01',
                    inserted: undefined,
                    receipt: {source: REMOTE_URL, localSource: uriFor('missing_inserted.jpg')},
                }),
            });
            await waitForBatchedUpdates();

            await runStartupSweep();

            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('keeps synced scan receipts younger than 30 days, errored, queued, or still local', async () => {
            await savePersistedRequest({command: WRITE_COMMANDS.REQUEST_MONEY, data: {receipt: {source: uriFor('queued_old.jpg')}}} as AnyRequest);

            await Onyx.mergeCollection(ONYXKEYS.COLLECTION.TRANSACTION, {
                [`${ONYXKEYS.COLLECTION.TRANSACTION}tx_young`]: makeTransaction('tx_young', {
                    inserted: YOUNG_INSERTED,
                    receipt: {source: REMOTE_URL, localSource: uriFor('young_scan.jpg')},
                }),
                [`${ONYXKEYS.COLLECTION.TRANSACTION}tx_err`]: makeTransaction('tx_err', {
                    inserted: OLD_INSERTED,
                    receipt: {source: REMOTE_URL, localSource: uriFor('err_scan.jpg')},
                    errors: {error1: {error: CONST.IOU.RECEIPT_ERROR, source: uriFor('err_scan.jpg'), filename: 'err_scan.jpg'}},
                }),
                [`${ONYXKEYS.COLLECTION.TRANSACTION}tx_local`]: makeTransaction('tx_local', {
                    inserted: OLD_INSERTED,
                    receipt: {source: uriFor('unsynced_old.jpg'), localSource: uriFor('unsynced_old.jpg')},
                }),
                [`${ONYXKEYS.COLLECTION.TRANSACTION}tx_queued`]: makeTransaction('tx_queued', {
                    inserted: OLD_INSERTED,
                    receipt: {source: REMOTE_URL, localSource: uriFor('queued_old.jpg')},
                }),
            });
            await waitForBatchedUpdates();

            await runStartupSweep();

            expect(mockUnlink).not.toHaveBeenCalled();
            const young = await readOnceOnyxValue(`${ONYXKEYS.COLLECTION.TRANSACTION}tx_young`);
            expect(young?.receipt?.localSource).toBe(uriFor('young_scan.jpg'));
        });

        it('builds reference counts in a single pass with linear name lookups across many transactions', async () => {
            const batch: Record<string, Transaction> = {};
            const totalTransactions = 500;
            const expiredFiles = 100;
            for (let i = 0; i < totalTransactions; i++) {
                batch[`${ONYXKEYS.COLLECTION.TRANSACTION}tx_${i}`] = makeTransaction(`tx_${i}`, {
                    inserted: i < expiredFiles ? OLD_INSERTED : YOUNG_INSERTED,
                    receipt: i < expiredFiles ? {source: REMOTE_URL, localSource: uriFor(`batch_${i}.jpg`)} : {source: REMOTE_URL},
                });
            }
            await Onyx.mergeCollection(ONYXKEYS.COLLECTION.TRANSACTION, batch);
            await waitForBatchedUpdates();

            mockToDurableName.mockClear();
            await runStartupSweep();

            expect(mockUnlink).toHaveBeenCalledTimes(expiredFiles);
            // 100 lookups during candidate collection + 100 during single-pass count map = 200 (vs 50,000+ quadratic)
            expect(mockToDurableName.mock.calls.length).toBeLessThanOrEqual(expiredFiles * 3);
        });

        it('defers pruning when the store is not loaded yet and runs once HAS_LOADED_APP hydrates', async () => {
            await Onyx.set(
                `${ONYXKEYS.COLLECTION.TRANSACTION}tx_deferred`,
                makeTransaction('tx_deferred', {
                    inserted: OLD_INSERTED,
                    receipt: {source: REMOTE_URL, localSource: uriFor('deferred_scan.jpg')},
                }),
            );
            await Onyx.set(ONYXKEYS.HAS_LOADED_APP, false);
            await waitForBatchedUpdates();

            const originalRequestIdleCallback = global.requestIdleCallback;
            global.requestIdleCallback = (callback: IdleRequestCallback) => {
                callback({didTimeout: false, timeRemaining: () => 50});
                return 0;
            };

            try {
                await ReceiptStorage.sweepLeftovers();
                expect(mockUnlink).not.toHaveBeenCalled();

                await Onyx.set(ONYXKEYS.HAS_LOADED_APP, true);
                await waitForBatchedUpdates();
                expect(mockUnlink).toHaveBeenCalledWith(`${FOLDER}/deferred_scan.jpg`);
            } finally {
                global.requestIdleCallback = originalRequestIdleCallback;
            }
        });

        it('does not unlink when Onyx.mergeCollection fails', async () => {
            await Onyx.set(
                `${ONYXKEYS.COLLECTION.TRANSACTION}tx_old`,
                makeTransaction('tx_old', {
                    inserted: OLD_INSERTED,
                    receipt: {source: REMOTE_URL, localSource: uriFor('old_scan.jpg')},
                }),
            );
            await waitForBatchedUpdates();
            jest.spyOn(Onyx, 'mergeCollection').mockRejectedValueOnce(new Error('disk full'));

            await runStartupSweep();
            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('still clears localSource and continues other files if one unlink fails', async () => {
            await Onyx.mergeCollection(ONYXKEYS.COLLECTION.TRANSACTION, {
                [`${ONYXKEYS.COLLECTION.TRANSACTION}tx_a`]: makeTransaction('tx_a', {
                    inserted: OLD_INSERTED,
                    receipt: {source: REMOTE_URL, localSource: uriFor('a_old.jpg')},
                }),
                [`${ONYXKEYS.COLLECTION.TRANSACTION}tx_b`]: makeTransaction('tx_b', {
                    inserted: OLD_INSERTED,
                    receipt: {source: REMOTE_URL, localSource: uriFor('b_old.jpg')},
                }),
            });
            await waitForBatchedUpdates();

            mockUnlink.mockRejectedValueOnce(new Error('EPERM')).mockResolvedValueOnce(undefined);

            await expect(runStartupSweep()).resolves.toBeUndefined();

            expect(mockUnlink).toHaveBeenCalledWith(`${FOLDER}/a_old.jpg`);
            expect(mockUnlink).toHaveBeenCalledWith(`${FOLDER}/b_old.jpg`);
            const txA = await readOnceOnyxValue(`${ONYXKEYS.COLLECTION.TRANSACTION}tx_a`);
            expect(txA?.receipt?.localSource).toBeUndefined();
            expect(txA?.receipt?.source).toBe(REMOTE_URL);
        });
    });
});
