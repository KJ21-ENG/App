import {act, fireEvent, render, screen} from '@testing-library/react-native';

import ComposeProviders from '@components/ComposeProviders';
import {LocaleContextProvider} from '@components/LocaleContextProvider';
import OnyxListItemProvider from '@components/OnyxListItemProvider';

import DuplicateTransactionItem from '@pages/TransactionDuplicate/DuplicateTransactionItem';

import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';
import type {ReportAction, Transaction} from '@src/types/onyx';

import React from 'react';
import Onyx from 'react-native-onyx';

import createMock from '../utils/createMock';
import getOnyxValue from '../utils/getOnyxValue';
import waitForBatchedUpdatesWithAct from '../utils/waitForBatchedUpdatesWithAct';

jest.mock('@components/TransactionItemRow', () => () => null);

const REPORT_ID = 'expenseReport1';
const THREAD_ID = 'thread1';
const ACTION_CREATED = '2026-12-20 10:00:00.000';
const transaction = createMock<Transaction>({
    transactionID: 'transaction1',
    reportID: REPORT_ID,
    amount: 100,
    currency: CONST.CURRENCY.USD,
    created: '2026-12-20',
    merchant: 'Cafe',
    comment: {comment: 'Lunch'},
});

describe('DuplicateTransactionItem', () => {
    beforeAll(() => {
        Onyx.init({keys: ONYXKEYS});
    });

    afterEach(async () => {
        await act(async () => {
            await Onyx.clear();
        });
    });

    it('stores the thread of the pressed expense, so its page shows the expense before OpenReport answers', async () => {
        // Given a duplicate that is stored with its report and IOU action, while its thread was never opened on this device
        await act(async () => {
            await Onyx.merge(`${ONYXKEYS.COLLECTION.TRANSACTION}transaction1`, transaction);
            await Onyx.merge(`${ONYXKEYS.COLLECTION.REPORT}${REPORT_ID}`, {reportID: REPORT_ID, type: CONST.REPORT.TYPE.EXPENSE, policyID: 'policy1'});
            await Onyx.merge(`${ONYXKEYS.COLLECTION.REPORT_ACTIONS}${REPORT_ID}`, {
                action1: createMock<ReportAction>({
                    reportActionID: 'action1',
                    actionName: CONST.REPORT.ACTIONS.TYPE.IOU,
                    created: ACTION_CREATED,
                    childReportID: THREAD_ID,
                    originalMessage: {type: CONST.IOU.REPORT_ACTION_TYPE.CREATE, IOUReportID: REPORT_ID, IOUTransactionID: 'transaction1', amount: 100, currency: CONST.CURRENCY.USD},
                }),
            });
        });
        const onPreviewPressed = jest.fn(() => Promise.resolve());
        render(
            <ComposeProviders components={[OnyxListItemProvider, LocaleContextProvider]}>
                <DuplicateTransactionItem
                    transaction={transaction}
                    isLastItem
                    isSelected={false}
                    shouldShowSelection={false}
                    onSelectTransaction={jest.fn()}
                    onPreviewPressed={onPreviewPressed}
                />
            </ComposeProviders>,
        );
        await waitForBatchedUpdatesWithAct();

        // When it is pressed
        fireEvent.press(screen.getByLabelText('Lunch'));
        await waitForBatchedUpdatesWithAct();

        // Then its thread is stored under its report with the time of the expense's action, and its read time is left to OpenReport
        const thread = await getOnyxValue(`${ONYXKEYS.COLLECTION.REPORT}${THREAD_ID}`);
        expect(thread).toMatchObject({reportID: THREAD_ID, parentReportID: REPORT_ID, parentReportActionID: 'action1', policyID: 'policy1', lastVisibleActionCreated: ACTION_CREATED});
        expect(thread?.lastReadTime).toBeUndefined();
        expect(onPreviewPressed).toHaveBeenCalledWith(THREAD_ID, 'transaction1');
    });
});
