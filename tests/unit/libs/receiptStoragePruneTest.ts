import DateUtils from '@libs/DateUtils';
import readOnceOnyxValue from '@libs/readOnceOnyxValue';
import type ReceiptStorageType from '@libs/ReceiptStorage/types';
import releaseUploadedFiles from '@libs/releaseUploadedFiles';

import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';
import type {Transaction} from '@src/types/onyx';
import type {AnyRequest} from '@src/types/onyx/Request';

import Onyx from 'react-native-onyx';

import waitForBatchedUpdates from '../../utils/waitForBatchedUpdates';

const FOLDER = '/var/mobile/Containers/Data/Application/AAAA-1111/Documents/Receipts-Upload';
const REMOTE_URL = 'https://www.expensify.com/receipts/w_remote.jpg';
const DAY_MS = 24 * 60 * 60 * 1000;
const OLD_INSERTED = DateUtils.getDBTime(Date.now() - 35 * DAY_MS);
const YOUNG_INSERTED = DateUtils.getDBTime(Date.now() - 20 * DAY_MS);

const mockExists = jest.fn<Promise<boolean>, [string]>();
const mockUnlink = jest.fn<Promise<void>, [string]>();
const mockReadDir = jest.fn<Promise<Array<{name: string}>>, [string]>();
const mockGetAllIncludingOngoing = jest.fn<AnyRequest[], []>();
const mockGetCurrentFlushPromise = jest.fn<Promise<void>, []>();
const mockMarkUploaded = jest.fn<void, [string]>();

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

jest.mock('@userActions/PersistedRequests', () => ({
    ...jest.requireActual<Record<string, unknown>>('@userActions/PersistedRequests'),
    getAllIncludingOngoing: () => mockGetAllIncludingOngoing(),
}));

jest.mock('@libs/actions/QueuedOnyxUpdates', () => ({
    ...jest.requireActual<Record<string, unknown>>('@libs/actions/QueuedOnyxUpdates'),
    getCurrentFlushPromise: () => mockGetCurrentFlushPromise(),
}));

jest.mock('@libs/ReceiptStorage', () => ({
    __esModule: true,
    default: {
        ...jest.requireActual<{default: Record<string, unknown>}>('@libs/ReceiptStorage').default,
        markUploaded: (source: string) => mockMarkUploaded(source),
    },
}));

const {default: NativeReceiptStorage}: {default: ReceiptStorageType} = jest.requireActual('@libs/ReceiptStorage/index.native.ts');

function uriFor(name: string): string {
    return `file://${FOLDER}/${name}`;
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

async function runStartupSweep() {
    const originalRequestIdleCallback = global.requestIdleCallback;
    global.requestIdleCallback = (callback: IdleRequestCallback) => {
        callback({didTimeout: false, timeRemaining: () => 50});
        return 0;
    };
    try {
        await NativeReceiptStorage.sweepLeftovers();
    } finally {
        global.requestIdleCallback = originalRequestIdleCallback;
    }
}

describe('ReceiptStorage native ownership cleanup', () => {
    beforeAll(() => {
        Onyx.init({keys: ONYXKEYS});
    });

    beforeEach(async () => {
        jest.clearAllMocks();
        jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-22T00:00:00Z'));
        mockExists.mockResolvedValue(true);
        mockUnlink.mockResolvedValue(undefined);
        mockReadDir.mockResolvedValue([]);
        mockGetAllIncludingOngoing.mockReturnValue([]);
        mockGetCurrentFlushPromise.mockResolvedValue(undefined);
        await Onyx.clear();
        await Onyx.set(ONYXKEYS.HAS_LOADED_APP, true);
        await waitForBatchedUpdates();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    describe('releaseUploadedFiles', () => {
        it('extracts native plain file and receipt objects where instanceof File is false', async () => {
            const additionalFileKey = 'file_1';
            releaseUploadedFiles(
                {
                    command: 'AddAttachment',
                    data: {
                        reportActionID: 'action1',
                        file: {uri: uriFor('photo_1.jpg'), name: 'photo.jpg', type: 'image/jpeg'},
                        [additionalFileKey]: {uri: uriFor('photo_2.jpg'), source: uriFor('photo_2.jpg')},
                        bundled: {source: 42},
                    },
                } as AnyRequest,
                {
                    onyxData: [{onyxMethod: Onyx.METHOD.MERGE, key: `${ONYXKEYS.COLLECTION.REPORT_ACTIONS}r1`, value: {action1: {reportActionID: 'action1'}}}],
                },
            );

            await waitForBatchedUpdates();

            expect(mockMarkUploaded).toHaveBeenCalledTimes(2);
            expect(mockMarkUploaded).toHaveBeenCalledWith(uriFor('photo_1.jpg'));
            expect(mockMarkUploaded).toHaveBeenCalledWith(uriFor('photo_2.jpg'));
        });

        it('skips release when HTTP 200 has no server receipt copy or when flushing Onyx updates fails', async () => {
            releaseUploadedFiles(
                {
                    command: 'RequestMoney',
                    data: {transactionID: 'tx_1', receipt: {source: uriFor('no_server_copy.jpg')}},
                } as AnyRequest,
                {onyxData: []},
            );

            mockGetCurrentFlushPromise.mockRejectedValueOnce(new Error('flush failed'));
            releaseUploadedFiles(
                {
                    command: 'RequestMoney',
                    data: {transactionID: 'tx_2', receipt: {source: uriFor('flush_failed.jpg')}},
                } as AnyRequest,
                {
                    onyxData: [{onyxMethod: Onyx.METHOD.MERGE, key: `${ONYXKEYS.COLLECTION.TRANSACTION}tx_2`, value: {receipt: {source: REMOTE_URL}}}],
                },
            );

            await waitForBatchedUpdates();

            expect(mockMarkUploaded).not.toHaveBeenCalled();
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

            NativeReceiptStorage.markUploaded(uriFor('chat_1.jpg'));
            NativeReceiptStorage.markUploaded(uriFor('split_1.jpg'));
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

            NativeReceiptStorage.markUploaded(uriFor('scan_1.jpg'));
            await waitForBatchedUpdates();

            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('keeps a file shared by another queued or ongoing request until the last one finishes', async () => {
            const shared = uriFor('shared_1.jpg');
            mockGetAllIncludingOngoing.mockReturnValue([{command: 'CategorizeTrackedExpense', data: {receipt: {source: shared}}} as AnyRequest]);

            NativeReceiptStorage.markUploaded(shared);
            await waitForBatchedUpdates();
            expect(mockUnlink).not.toHaveBeenCalled();

            mockGetAllIncludingOngoing.mockReturnValue([]);
            NativeReceiptStorage.markUploaded(shared);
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

            NativeReceiptStorage.markUploaded(uriFor('failed_retry.jpg'));
            NativeReceiptStorage.markUploaded(uriFor('still_local.jpg'));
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

            NativeReceiptStorage.markUploaded(uriFor('draft_single.jpg'));
            NativeReceiptStorage.markUploaded(uriFor('page_2.jpg'));
            await waitForBatchedUpdates();

            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('keeps everything when the Onyx store is not loaded yet or the path is outside Receipts-Upload', async () => {
            await Onyx.set(ONYXKEYS.HAS_LOADED_APP, false);
            await waitForBatchedUpdates();

            NativeReceiptStorage.markUploaded(uriFor('unloaded.jpg'));
            await Onyx.set(ONYXKEYS.HAS_LOADED_APP, true);
            await waitForBatchedUpdates();
            NativeReceiptStorage.markUploaded('file:///var/mobile/Caches/other.jpg');
            await waitForBatchedUpdates();

            expect(mockUnlink).not.toHaveBeenCalled();
        });

        it('swallows unlink failures without throwing', async () => {
            mockUnlink.mockRejectedValueOnce(new Error('EACCES'));

            expect(() => NativeReceiptStorage.markUploaded(uriFor('locked.jpg'))).not.toThrow();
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
            mockGetAllIncludingOngoing.mockReturnValue([{command: 'RequestMoney', data: {receipt: {source: uriFor('queued_old.jpg')}}} as AnyRequest]);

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
                await NativeReceiptStorage.sweepLeftovers();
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
