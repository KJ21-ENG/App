import {cleanup, render, screen} from '@testing-library/react-native';

import type {ReceiptImageProps} from '@components/ReceiptImage';
import ReportActionItemImage from '@components/ReportActionItem/ReportActionItemImage';

import {clear as clearPersistedRequests, getLength as getPersistedRequestsLength} from '@libs/actions/PersistedRequests';
import * as QueuedOnyxUpdates from '@libs/actions/QueuedOnyxUpdates';
import {WRITE_COMMANDS} from '@libs/API/types';
import * as SequentialQueue from '@libs/Network/SequentialQueue';
import * as NetworkState from '@libs/NetworkState';
import ReceiptStorage from '@libs/ReceiptStorage';
import {getThumbnailAndImageURIs} from '@libs/ReceiptUtils';
import releaseUploadedFiles from '@libs/releaseUploadedFiles';
import * as RequestModule from '@libs/Request';

import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';
import type {Transaction} from '@src/types/onyx';
import type {AnyRequest} from '@src/types/onyx/Request';
import type Response from '@src/types/onyx/Response';
import type {SearchResultDataType} from '@src/types/onyx/SearchResults';

import type {ComponentType, ReactNode} from 'react';
import type {ImageProps} from 'react-native';
import type {NullishDeep, OnyxKey} from 'react-native-onyx';

import React from 'react';
import {View} from 'react-native';
import Onyx from 'react-native-onyx';

import getOnyxValue from '../../utils/getOnyxValue';
import waitForBatchedUpdates from '../../utils/waitForBatchedUpdates';

jest.mock('@libs/ReceiptStorage', () => jest.requireActual<Record<string, unknown>>('@libs/ReceiptStorage/index.ts'));

jest.mock('@libs/ActiveClientManager', () => ({
    isClientTheLeader: jest.fn(() => true),
    isReady: jest.fn(() => Promise.resolve()),
    init: jest.fn(),
    getLogTab: jest.fn(),
}));

jest.mock('@hooks/useNetwork', () => jest.fn(() => ({isOffline: false})));
jest.mock('@hooks/useThemeStyles', () => jest.fn(() => ({})));
jest.mock('@hooks/useLocalize', () => jest.fn(() => ({translate: (key: string) => key})));
jest.mock('@hooks/useLazyAsset', () => ({useMemoizedLazyExpensifyIcons: jest.fn(() => ({}))}));
jest.mock('@components/ShowContextMenuContext', () => ({useShowContextMenuState: jest.fn(() => ({}))}));
jest.mock('@components/ReportActionItem/ReceiptPDFOverlay', () => () => null);
jest.mock('@components/ReportActionItem/deferReceiptNavigation', () => ({__esModule: true, default: (callback: () => void) => callback()}));

jest.mock('@components/ConfirmedRoute', () => {
    const {Text: MockText} = jest.requireActual<{Text: ComponentType<{children: ReactNode}>}>('react-native');
    return () => <MockText>confirmed-route</MockText>;
});

jest.mock('@components/ReceiptImage', () => {
    const {Image: MockImage} = jest.requireActual<{Image: ComponentType<ImageProps>}>('react-native');
    return ({source, onLoadFailure}: ReceiptImageProps) => (
        <MockImage
            testID="receipt-image"
            source={typeof source === 'string' ? {uri: source} : source}
            onError={onLoadFailure}
        />
    );
});

const REMOTE_RECEIPT_1 = 'https://www.expensify.com/receipts/w_web_test_1.jpg';
const REMOTE_RECEIPT_2 = 'https://www.expensify.com/receipts/w_web_test_2.jpg';

function createBlobFile(uri: string, source?: string): File {
    const file = new File(['receipt-bytes'], 'receipt.jpg', {type: 'image/jpeg'});
    return Object.assign(file, source ? {uri, source} : {uri});
}

function buildTransaction(transactionID: string, overrides: Partial<Transaction> = {}): Transaction {
    return {
        transactionID,
        reportID: 'report1',
        amount: 1200,
        currency: CONST.CURRENCY.USD,
        created: '2026-12-22',
        merchant: 'Coffee Shop',
        receipt: {
            source: REMOTE_RECEIPT_1,
            filename: 'receipt.jpg',
            state: CONST.IOU.RECEIPT_STATE.SCAN_READY,
        },
        ...overrides,
    };
}

function renderReceiptImage(transaction: Transaction) {
    const receiptURIs = getThumbnailAndImageURIs(transaction);
    return render(
        <ReportActionItemImage
            {...receiptURIs}
            transaction={transaction}
            shouldUseThumbnailImage
        />,
    );
}

function buildTransactionSuccessResponse(transactionID: string, remoteSource: string): Response<OnyxKey> {
    return {
        jsonCode: CONST.JSON_CODE.SUCCESS,
        onyxData: [
            {
                onyxMethod: Onyx.METHOD.MERGE,
                key: `${ONYXKEYS.COLLECTION.TRANSACTION}${transactionID}`,
                value: {
                    receipt: {
                        source: remoteSource,
                        filename: 'receipt.jpg',
                    },
                },
            },
        ],
    };
}

const flushMicrotasks = async () => {
    await new Promise<void>((resolve) => {
        setImmediate(resolve);
    });
    await Promise.resolve();
};

describe('web releaseUploadedFiles and ReceiptStorage', () => {
    let revokeObjectURLSpy: jest.SpyInstance<void, [string]>;

    beforeAll(() => {
        // Match src/setup/index.ts so Onyx.update merges transaction receipt updates into cached search snapshots.
        Onyx.init({keys: ONYXKEYS, snapshotMergeKeys: ['pendingAction', 'pendingFields', 'receipt']});
    });

    beforeEach(async () => {
        revokeObjectURLSpy = jest.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        NetworkState.setForceOffline(false);
        SequentialQueue.resetQueue();
        await clearPersistedRequests();
        await Onyx.clear();
        await SequentialQueue.clearQueueFlushedData();
        await QueuedOnyxUpdates.flushQueue();
        await waitForBatchedUpdates();
    });

    afterEach(() => {
        cleanup();
        jest.restoreAllMocks();
        SequentialQueue.resetQueue();
        NetworkState.setForceOffline(false);
    });

    describe('1. SequentialQueue upload gating', () => {
        it('releases the object URL after a successful transaction upload whose response carries the server copy', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case1-tx-success';
            const file = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            const response = buildTransactionSuccessResponse('tx1', REMOTE_RECEIPT_1);
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);
                return response;
            });

            const uploadRequest: AnyRequest = {
                command: WRITE_COMMANDS.REQUEST_MONEY,
                data: {transactionID: 'tx1', receipt: file},
            };

            await SequentialQueue.push(uploadRequest);
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
            expect(revokeObjectURLSpy).toHaveBeenCalledWith(blobUrl);
            expect(ReceiptStorage.resolve(blobUrl)).toBeUndefined();
        });

        it('releases the object URL after a successful chat attachment upload whose response carries the reportAction', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case1-chat-success';
            const file = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            const response: Response<OnyxKey> = {
                jsonCode: CONST.JSON_CODE.SUCCESS,
                onyxData: [
                    {
                        onyxMethod: Onyx.METHOD.MERGE,
                        key: `${ONYXKEYS.COLLECTION.REPORT_ACTIONS}report1`,
                        value: {
                            action1: {
                                reportActionID: 'action1',
                            },
                        },
                    },
                ],
            };
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);
                return response;
            });

            const uploadRequest: AnyRequest = {
                command: WRITE_COMMANDS.ADD_ATTACHMENT,
                data: {reportActionID: 'action1', file},
            };

            await SequentialQueue.push(uploadRequest);
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
            expect(revokeObjectURLSpy).toHaveBeenCalledWith(blobUrl);
        });

        it('does not release the object URL on a failed server response', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case1-failed-400';
            const file = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            const failedResponse: Response<OnyxKey> = {
                jsonCode: 400,
                onyxData: buildTransactionSuccessResponse('txFailed', REMOTE_RECEIPT_1).onyxData,
            };
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                await QueuedOnyxUpdates.queueOnyxUpdates(failedResponse.onyxData ?? []);
                return failedResponse;
            });

            const uploadRequest: AnyRequest = {
                command: WRITE_COMMANDS.REQUEST_MONEY,
                data: {transactionID: 'txFailed', receipt: file},
            };

            await SequentialQueue.push(uploadRequest);
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);
        });

        it('does not release the object URL on a 200 response that lacks a server copy', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case1-no-server-copy';
            const file = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            const noCopyResponse: Response<OnyxKey> = {
                jsonCode: CONST.JSON_CODE.SUCCESS,
                onyxData: [
                    {
                        onyxMethod: Onyx.METHOD.MERGE,
                        key: `${ONYXKEYS.COLLECTION.TRANSACTION}txNoCopy`,
                        value: {
                            errors: {
                                uploadError: 'Receipt could not be saved',
                            },
                        },
                    },
                ],
            };
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                await QueuedOnyxUpdates.queueOnyxUpdates(noCopyResponse.onyxData ?? []);
                return noCopyResponse;
            });

            const uploadRequest: AnyRequest = {
                command: WRITE_COMMANDS.REQUEST_MONEY,
                data: {transactionID: 'txNoCopy', receipt: file},
            };

            await SequentialQueue.push(uploadRequest);
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);
        });

        it('does not release the object URL while shouldPauseQueue is set on the response', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case1-paused-queue';
            const file = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            const pausedResponse: Response<OnyxKey> = {
                ...buildTransactionSuccessResponse('txPaused', REMOTE_RECEIPT_1),
                shouldPauseQueue: true,
            };
            jest.spyOn(RequestModule, 'processWithMiddleware').mockResolvedValue(pausedResponse);

            const uploadRequest: AnyRequest = {
                command: WRITE_COMMANDS.REQUEST_MONEY,
                data: {transactionID: 'txPaused', receipt: file},
            };

            await SequentialQueue.push(uploadRequest);
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect(SequentialQueue.isPaused()).toBe(true);
            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);
        });
    });

    describe('2. QueuedOnyxUpdates flush ordering and failure', () => {
        it('releases only after the queued Onyx updates have been applied', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case2-deferred-flush';
            const file = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            const response = buildTransactionSuccessResponse('txDeferred', REMOTE_RECEIPT_1);
            await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);

            releaseUploadedFiles({command: WRITE_COMMANDS.REQUEST_MONEY, data: {transactionID: 'txDeferred', receipt: file}}, response);
            await flushMicrotasks();

            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);

            await QueuedOnyxUpdates.flushQueue();
            await flushMicrotasks();

            expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
            expect(revokeObjectURLSpy).toHaveBeenCalledWith(blobUrl);
            expect(ReceiptStorage.resolve(blobUrl)).toBeUndefined();
        });

        it('does not release at all if applying the queued Onyx updates fails', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case2-flush-fails';
            const file = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            const response = buildTransactionSuccessResponse('txFlushFail', REMOTE_RECEIPT_1);
            await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);

            const updateSpy = jest.spyOn(Onyx, 'update').mockRejectedValueOnce(new Error('Onyx write failed'));

            releaseUploadedFiles({command: WRITE_COMMANDS.REQUEST_MONEY, data: {transactionID: 'txFlushFail', receipt: file}}, response);

            await expect(QueuedOnyxUpdates.flushQueue()).rejects.toThrow('Onyx write failed');
            await flushMicrotasks();
            updateSpy.mockRestore();

            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);
        });
    });

    describe('3. Ref-counted holds across mounted receipt images', () => {
        it('does not release while one of two mounted receipt images still shows it, and releases when the last unmounts', () => {
            const blobUrl = 'blob:https://new.expensify.com/case3-two-views';
            ReceiptStorage.retain(blobUrl);

            const transaction = buildTransaction('txTwoViews', {
                receipt: {source: REMOTE_RECEIPT_1, localSource: blobUrl, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.SCAN_READY},
            });
            const receiptURIs = getThumbnailAndImageURIs(transaction);

            const view = render(
                <>
                    <ReportActionItemImage
                        key="first"
                        {...receiptURIs}
                        transaction={transaction}
                        shouldUseThumbnailImage
                    />
                    <ReportActionItemImage
                        key="second"
                        {...receiptURIs}
                        transaction={transaction}
                        shouldUseThumbnailImage
                    />
                </>,
            );

            expect(screen.getAllByTestId('receipt-image')).toHaveLength(2);
            for (const image of screen.getAllByTestId('receipt-image')) {
                expect(image).toHaveProp('source', {uri: blobUrl});
            }

            ReceiptStorage.markUploaded(blobUrl);
            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);

            // Unmount only the first image; the second must keep the blob URL alive.
            view.rerender(
                <>
                    {false}
                    <ReportActionItemImage
                        key="second"
                        {...receiptURIs}
                        transaction={transaction}
                        shouldUseThumbnailImage
                    />
                </>,
            );
            expect(screen.getAllByTestId('receipt-image')).toHaveLength(1);
            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);

            // Unmount the last image; now the blob URL must be released.
            view.unmount();
            expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
            expect(revokeObjectURLSpy).toHaveBeenCalledWith(blobUrl);
            expect(ReceiptStorage.resolve(blobUrl)).toBeUndefined();
        });
    });

    describe('4. Retain, mount, and markUploaded lifecycle', () => {
        it('keeps the local URL alive while a receipt image mounted after retain is shown, then revokes on unmount', () => {
            const blobUrl = 'blob:https://new.expensify.com/case4-retain-then-mount';
            ReceiptStorage.retain(blobUrl);

            const transaction = buildTransaction('txRetainThenMount', {
                receipt: {source: REMOTE_RECEIPT_1, localSource: blobUrl, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.SCAN_READY},
            });

            const view = renderReceiptImage(transaction);
            expect(screen.getByTestId('receipt-image')).toHaveProp('source', {uri: blobUrl});

            ReceiptStorage.markUploaded(blobUrl);
            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);

            view.unmount();
            expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
            expect(revokeObjectURLSpy).toHaveBeenCalledWith(blobUrl);
            expect(ReceiptStorage.resolve(blobUrl)).toBeUndefined();
        });

        it('falls back to the server receipt when a receipt image mounts after markUploaded already revoked the local copy', () => {
            const blobUrl = 'blob:https://new.expensify.com/case4-mounted-after-revoked';
            ReceiptStorage.retain(blobUrl);
            ReceiptStorage.markUploaded(blobUrl);

            expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
            expect(revokeObjectURLSpy).toHaveBeenCalledWith(blobUrl);

            const transaction = buildTransaction('txAfterRevoke', {
                receipt: {source: REMOTE_RECEIPT_1, localSource: blobUrl, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.SCAN_READY},
            });
            renderReceiptImage(transaction);

            expect(screen.getByTestId('receipt-image')).toHaveProp('source', {uri: `${REMOTE_RECEIPT_1}.1024.jpg`});
        });

        it('keeps the local copy alive when a second receipt image mounts after markUploaded while the first is still shown', () => {
            const blobUrl = 'blob:https://new.expensify.com/case4-second-mounts-after-mark';
            ReceiptStorage.retain(blobUrl);

            const transaction = buildTransaction('txAfterMarkHeld', {
                receipt: {source: REMOTE_RECEIPT_1, localSource: blobUrl, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.SCAN_READY},
            });
            const receiptURIs = getThumbnailAndImageURIs(transaction);

            const view = render(
                <View>
                    <ReportActionItemImage
                        key="first"
                        {...receiptURIs}
                        transaction={transaction}
                        shouldUseThumbnailImage
                    />
                    {false}
                </View>,
            );
            ReceiptStorage.markUploaded(blobUrl);
            expect(revokeObjectURLSpy).not.toHaveBeenCalled();

            // Mount a second image after markUploaded while the first is still mounted.
            view.rerender(
                <View>
                    <ReportActionItemImage
                        key="first"
                        {...receiptURIs}
                        transaction={transaction}
                        shouldUseThumbnailImage
                    />
                    <ReportActionItemImage
                        key="second"
                        {...receiptURIs}
                        transaction={transaction}
                        shouldUseThumbnailImage
                    />
                </View>,
            );
            expect(screen.getAllByTestId('receipt-image')).toHaveLength(2);
            expect(screen.getAllByTestId('receipt-image').at(1)).toHaveProp('source', {uri: blobUrl});

            // Unmount only the first image; the second mounted after markUploaded must stay alive.
            view.rerender(
                <View>
                    {false}
                    <ReportActionItemImage
                        key="second"
                        {...receiptURIs}
                        transaction={transaction}
                        shouldUseThumbnailImage
                    />
                </View>,
            );
            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);

            view.unmount();
            expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
            expect(revokeObjectURLSpy).toHaveBeenCalledWith(blobUrl);
        });

        it('keeps the second object URL alive when the same file is picked twice as two distinct URLs', () => {
            const firstBlobUrl = 'blob:https://new.expensify.com/case4-picked-first';
            const secondBlobUrl = 'blob:https://new.expensify.com/case4-picked-second';
            ReceiptStorage.retain(firstBlobUrl);
            ReceiptStorage.retain(secondBlobUrl);

            ReceiptStorage.markUploaded(firstBlobUrl);

            expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
            expect(revokeObjectURLSpy).toHaveBeenCalledWith(firstBlobUrl);
            expect(ReceiptStorage.resolve(firstBlobUrl)).toBeUndefined();
            expect(ReceiptStorage.resolve(secondBlobUrl)).toBe(secondBlobUrl);

            const secondTransaction = buildTransaction('txSecondPick', {
                receipt: {source: REMOTE_RECEIPT_2, localSource: secondBlobUrl, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.SCAN_READY},
            });
            renderReceiptImage(secondTransaction);

            expect(screen.getByTestId('receipt-image')).toHaveProp('source', {uri: secondBlobUrl});
        });
    });

    describe('5. Shared file across queued requests, rollback, and tracked-expense draft', () => {
        it('keeps the file readable while a second queued WRITE request referencing the same file is still in flight, then releases after queue drain', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case5a-second-write-in-flight';
            const sharedFile = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            let resolveSecondRequest: (response: Response<OnyxKey>) => void = () => {};
            const secondRequestStarted = new Promise<void>((resolve) => {
                let callCount = 0;
                jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                    callCount += 1;
                    if (callCount === 1) {
                        const firstResponse = buildTransactionSuccessResponse('txSharedQueue1', REMOTE_RECEIPT_1);
                        await QueuedOnyxUpdates.queueOnyxUpdates(firstResponse.onyxData ?? []);
                        return firstResponse;
                    }
                    resolve();
                    const secondResponse = await new Promise<Response<OnyxKey>>((settle) => {
                        resolveSecondRequest = settle;
                    });
                    await QueuedOnyxUpdates.queueOnyxUpdates(secondResponse.onyxData ?? []);
                    return secondResponse;
                });
            });

            SequentialQueue.pause();
            await SequentialQueue.push({
                command: WRITE_COMMANDS.TRACK_EXPENSE,
                data: {transactionID: 'txSharedQueue1', receipt: sharedFile},
            });
            await SequentialQueue.push({
                command: WRITE_COMMANDS.CATEGORIZE_TRACKED_EXPENSE,
                data: {transactionID: 'txSharedQueue1', receipt: sharedFile},
            });
            SequentialQueue.unpause();

            await secondRequestStarted;
            await flushMicrotasks();

            // Request 1's WRITE response is staged until the whole queue drains, so Request 2 still has a live URL.
            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);

            resolveSecondRequest(buildTransactionSuccessResponse('txSharedQueue1', REMOTE_RECEIPT_2));
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect(revokeObjectURLSpy).toHaveBeenCalledWith(blobUrl);
            expect(ReceiptStorage.resolve(blobUrl)).toBeUndefined();
        });

        it('keeps the first receipt alive when a queued ReplaceReceipt on a manual expense fails and restores the first receipt in the same flush (3b)', async () => {
            const firstBlobUrl = 'blob:https://new.expensify.com/case5b-first-manual';
            const secondBlobUrl = 'blob:https://new.expensify.com/case5b-replacement-refused';
            const firstFile = createBlobFile(firstBlobUrl);
            const secondFile = createBlobFile(secondBlobUrl);
            ReceiptStorage.retain(firstBlobUrl);

            const transactionID = 'txReplaceRollback';
            const transactionKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${transactionID}`;
            await Onyx.set(
                transactionKey,
                buildTransaction(transactionID, {
                    receipt: {source: secondBlobUrl, localSource: null, filename: 'replacement.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
                }),
            );

            let callCount = 0;
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                callCount += 1;
                if (callCount === 1) {
                    const firstResponse = buildTransactionSuccessResponse(transactionID, REMOTE_RECEIPT_1);
                    await QueuedOnyxUpdates.queueOnyxUpdates(firstResponse.onyxData ?? []);
                    return firstResponse;
                }
                // ReplaceReceipt returns 402 and its failureData restores oldReceipt (firstBlobUrl, no localSource) on the same transaction in the same flush.
                await QueuedOnyxUpdates.queueOnyxUpdates([
                    {
                        onyxMethod: Onyx.METHOD.MERGE,
                        key: transactionKey,
                        value: {
                            receipt: {
                                source: firstBlobUrl,
                                filename: 'receipt.jpg',
                                state: CONST.IOU.RECEIPT_STATE.OPEN,
                            },
                            errors: {
                                replaceError: 'Replace receipt failed',
                            },
                        },
                    },
                ]);
                return {jsonCode: 402};
            });

            SequentialQueue.pause();
            await SequentialQueue.push({
                command: WRITE_COMMANDS.REQUEST_MONEY,
                data: {transactionID, receipt: firstFile},
            });
            await SequentialQueue.push({
                command: WRITE_COMMANDS.REPLACE_RECEIPT,
                data: {transactionID, receipt: secondFile},
            });
            SequentialQueue.unpause();

            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            // Failure rollback restored firstBlobUrl onto the transaction, so it must not be revoked.
            expect((await getOnyxValue(transactionKey))?.receipt?.source).toBe(firstBlobUrl);
            expect(revokeObjectURLSpy).not.toHaveBeenCalledWith(firstBlobUrl);
            expect(ReceiptStorage.resolve(firstBlobUrl)).toBe(firstBlobUrl);
        });

        it('keeps the file alive when Submit/Categorize/Share copied the blob URL to transactionsDraft before TrackExpense finished (3c)', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case5c-tracked-draft';
            const sharedFile = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            const transactionID = 'txTrackedDraft';
            const transactionKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${transactionID}`;
            const draftKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION_DRAFT}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION_DRAFT}${transactionID}`;
            const trackedTransaction = buildTransaction(transactionID, {
                receipt: {source: blobUrl, localSource: blobUrl, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.SCAN_READY},
            });
            await Onyx.set(transactionKey, trackedTransaction);
            await Onyx.set(draftKey, trackedTransaction);

            const response = buildTransactionSuccessResponse(transactionID, REMOTE_RECEIPT_1);
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);
                return response;
            });

            await SequentialQueue.push({
                command: WRITE_COMMANDS.TRACK_EXPENSE,
                data: {transactionID, receipt: sharedFile},
            });
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            // The draft for the same transactionID still holds blobUrl as its only receipt.source.
            expect((await getOnyxValue(transactionKey))?.receipt?.source).toBe(REMOTE_RECEIPT_1);
            expect((await getOnyxValue(draftKey))?.receipt?.source).toBe(blobUrl);
            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);
        });

        it('keeps the file alive while mergeTransaction.receipt still names the local URL during a merge', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case5d-merge-receipt';
            const file = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            const targetID = 'txMergeTarget';
            const sourceID = 'txMergeSource';
            const sourceKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${sourceID}`;
            const mergeKey: `${typeof ONYXKEYS.COLLECTION.MERGE_TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.MERGE_TRANSACTION}${targetID}`;

            await Onyx.set(
                sourceKey,
                buildTransaction(sourceID, {
                    receipt: {source: blobUrl, localSource: null, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
                }),
            );
            await Onyx.merge(mergeKey, {
                targetTransactionID: targetID,
                sourceTransactionID: sourceID,
                receipt: {source: blobUrl, localSource: null, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
            });

            const response = buildTransactionSuccessResponse(sourceID, REMOTE_RECEIPT_1);
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);
                return response;
            });

            await SequentialQueue.push({
                command: WRITE_COMMANDS.REQUEST_MONEY,
                data: {transactionID: sourceID, receipt: file},
            });
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect((await getOnyxValue(sourceKey))?.receipt?.source).toBe(REMOTE_RECEIPT_1);
            expect((await getOnyxValue(mergeKey))?.receipt?.source).toBe(blobUrl);
            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);
        });

        it('keeps the file alive while mergeTransaction.eligibleTransactions still names the local URL before receipt selection', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case5e-merge-eligible-list';
            const file = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            const targetID = 'txMergeListTarget';
            const sourceID = 'txMergeListSource';
            const sourceKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${sourceID}`;
            const mergeKey: `${typeof ONYXKEYS.COLLECTION.MERGE_TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.MERGE_TRANSACTION}${targetID}`;
            const candidateTransaction = buildTransaction(sourceID, {
                receipt: {source: blobUrl, localSource: null, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
            });

            await Onyx.set(sourceKey, candidateTransaction);
            // Offline or manager merge populates eligibleTransactions before mergeTransaction.receipt is chosen.
            await Onyx.merge(mergeKey, {
                targetTransactionID: targetID,
                eligibleTransactions: [candidateTransaction],
            });

            const response = buildTransactionSuccessResponse(sourceID, REMOTE_RECEIPT_1);
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);
                return response;
            });

            await SequentialQueue.push({
                command: WRITE_COMMANDS.REQUEST_MONEY,
                data: {transactionID: sourceID, receipt: file},
            });
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect((await getOnyxValue(sourceKey))?.receipt?.source).toBe(REMOTE_RECEIPT_1);
            expect((await getOnyxValue(mergeKey))?.receipt).toBeUndefined();
            expect((await getOnyxValue(mergeKey))?.eligibleTransactions?.at(0)?.receipt?.source).toBe(blobUrl);
            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);
        });

        it('keeps the file alive when splitTransactionDraft still names it after another Create expense form replaces transactionsDraft_1', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case5f-split-draft';
            const file = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            const transactionID = 'txSplitDraft';
            const transactionKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${transactionID}`;
            const creationDraftKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION_DRAFT}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION_DRAFT}${CONST.IOU.OPTIMISTIC_TRANSACTION_ID}`;
            const splitDraftKey: `${typeof ONYXKEYS.COLLECTION.SPLIT_TRANSACTION_DRAFT}${string}` = `${ONYXKEYS.COLLECTION.SPLIT_TRANSACTION_DRAFT}${transactionID}`;
            // startSplitBill sets receipt.source without localSource and leaves transactionsDraft_1 behind (useSplitSubmission returns before cleanup).
            // Editing the split clones receipt.source into splitTransactionDraft_<id>; another Create expense form then replaces transactionsDraft_1 before upload ends.
            const splitTransaction = buildTransaction(transactionID, {
                reportID: CONST.REPORT.SPLIT_REPORT_ID,
                amount: 0,
                merchant: CONST.TRANSACTION.PARTIAL_TRANSACTION_MERCHANT,
                receipt: {source: blobUrl, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.SCAN_READY},
            });

            await Onyx.set(transactionKey, splitTransaction);
            await Onyx.set(creationDraftKey, splitTransaction);
            await Onyx.set(splitDraftKey, splitTransaction);
            await Onyx.set(creationDraftKey, buildTransaction(CONST.IOU.OPTIMISTIC_TRANSACTION_ID, {receipt: undefined}));

            const response = buildTransactionSuccessResponse(transactionID, REMOTE_RECEIPT_1);
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);
                return response;
            });

            await SequentialQueue.push({
                command: WRITE_COMMANDS.START_SPLIT_BILL,
                data: {transactionID, receipt: file},
            });
            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect((await getOnyxValue(transactionKey))?.receipt?.source).toBe(REMOTE_RECEIPT_1);
            expect((await getOnyxValue(creationDraftKey))?.receipt?.source).toBeUndefined();
            expect((await getOnyxValue(splitDraftKey))?.receipt?.source).toBe(blobUrl);
            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);
        });

        it('keeps the file alive when a search snapshot still names it after an upload and partial receipt edit merge in the same flush', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case5g-snapshot-stale';
            const file = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            const transactionID = 'txSnapshotStale';
            const transactionKey: `${typeof ONYXKEYS.COLLECTION.TRANSACTION}${string}` = `${ONYXKEYS.COLLECTION.TRANSACTION}${transactionID}`;
            const snapshotKey: `${typeof ONYXKEYS.COLLECTION.SNAPSHOT}${number}` = `${ONYXKEYS.COLLECTION.SNAPSHOT}171759`;
            const manualTransaction = buildTransaction(transactionID, {
                receipt: {source: blobUrl, filename: 'receipt.jpg', state: CONST.IOU.RECEIPT_STATE.OPEN},
            });
            const snapshotData: NullishDeep<SearchResultDataType> = {};
            snapshotData[`${ONYXKEYS.COLLECTION.REPORT}report1`] = {reportID: 'report1'};
            snapshotData[transactionKey] = manualTransaction;

            await Onyx.set(transactionKey, manualTransaction);
            await Onyx.merge(`${ONYXKEYS.COLLECTION.SNAPSHOT}999999`, {
                search: {hash: 999999, type: CONST.SEARCH.DATA_TYPES.EXPENSE, hasResults: false},
            });
            await Onyx.merge(snapshotKey, {
                search: {hash: 171759, type: CONST.SEARCH.DATA_TYPES.EXPENSE, hasResults: true},
                data: snapshotData,
            });

            let callCount = 0;
            jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                callCount += 1;
                if (callCount === 1) {
                    const uploadResponse = buildTransactionSuccessResponse(transactionID, REMOTE_RECEIPT_1);
                    await QueuedOnyxUpdates.queueOnyxUpdates(uploadResponse.onyxData ?? []);
                    return uploadResponse;
                }
                // Same flush: an edit response with receipt: {state: 'OPEN'} and no source causes Onyx 3.0.170's shallow snapshot merge to leave blobUrl in snapshot.data.
                const editResponse: Response<OnyxKey> = {
                    jsonCode: CONST.JSON_CODE.SUCCESS,
                    onyxData: [
                        {
                            onyxMethod: Onyx.METHOD.MERGE,
                            key: transactionKey,
                            value: {
                                merchant: 'Edited Cafe',
                                receipt: {
                                    state: CONST.IOU.RECEIPT_STATE.OPEN,
                                },
                            },
                        },
                    ],
                };
                await QueuedOnyxUpdates.queueOnyxUpdates(editResponse.onyxData ?? []);
                return editResponse;
            });

            SequentialQueue.pause();
            await SequentialQueue.push({
                command: WRITE_COMMANDS.REQUEST_MONEY,
                data: {transactionID, receipt: file},
            });
            await SequentialQueue.push({
                command: WRITE_COMMANDS.UPDATE_MONEY_REQUEST_MERCHANT,
                data: {transactionID, merchant: 'Edited Cafe'},
            });
            SequentialQueue.unpause();

            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect((await getOnyxValue(transactionKey))?.receipt?.source).toBe(REMOTE_RECEIPT_1);
            expect((await getOnyxValue(snapshotKey))?.data?.[transactionKey]?.receipt?.source).toBe(blobUrl);
            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);
        });
    });

    describe('6. Offline queueing and reconnect', () => {
        it('keeps the object URL while queued offline and releases it after reconnecting and uploading', async () => {
            const blobUrl = 'blob:https://new.expensify.com/case6-offline-reconnect';
            const file = createBlobFile(blobUrl);
            ReceiptStorage.retain(blobUrl);

            const response = buildTransactionSuccessResponse('txOffline', REMOTE_RECEIPT_1);
            const processSpy = jest.spyOn(RequestModule, 'processWithMiddleware').mockImplementation(async () => {
                await QueuedOnyxUpdates.queueOnyxUpdates(response.onyxData ?? []);
                return response;
            });

            NetworkState.setForceOffline(true);

            await SequentialQueue.push({
                command: WRITE_COMMANDS.REQUEST_MONEY,
                data: {transactionID: 'txOffline', receipt: file},
            });
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect(getPersistedRequestsLength()).toBe(1);
            expect(processSpy).not.toHaveBeenCalled();
            expect(revokeObjectURLSpy).not.toHaveBeenCalled();
            expect(ReceiptStorage.resolve(blobUrl)).toBe(blobUrl);

            NetworkState.setForceOffline(false);
            SequentialQueue.flush();

            await SequentialQueue.waitForIdle();
            await waitForBatchedUpdates();
            await flushMicrotasks();

            expect(processSpy).toHaveBeenCalledTimes(1);
            expect(getPersistedRequestsLength()).toBe(0);
            expect((await getOnyxValue(`${ONYXKEYS.COLLECTION.TRANSACTION}txOffline`))?.receipt?.source).toBe(REMOTE_RECEIPT_1);
            expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1);
            expect(revokeObjectURLSpy).toHaveBeenCalledWith(blobUrl);
            expect(ReceiptStorage.resolve(blobUrl)).toBeUndefined();
        });
    });
});
