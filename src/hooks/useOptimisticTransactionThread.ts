/**
 * A single-expense report shows its expense through the expense's thread report. That thread may not be in Onyx (e.g. the report was
 * never opened here, or after Clear cache), so the report body stays empty until OpenReport brings it. This writes the same minimal
 * thread that pressing an expense row writes, which is enough to show the expense until the real thread loads.
 */
import {setOptimisticTransactionThread} from '@libs/actions/Report';
import getNonEmptyStringOnyxID from '@libs/getNonEmptyStringOnyxID';
import getPlatform from '@libs/getPlatform';

import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';
import type {Report, ReportAction} from '@src/types/onyx';

import type {OnyxEntry} from 'react-native-onyx';

import {useEffect} from 'react';

import useNetwork from './useNetwork';
import useOnyxState from './useOnyxState';

function useOptimisticTransactionThread(report: OnyxEntry<Report>, reportActions: ReportAction[], transactionThreadReportID: string | undefined, isOpenedAtLinkedMessage = false) {
    const {isOffline} = useNetwork();
    const platform = getPlatform();
    const reportID = report?.reportID;
    const policyID = report?.policyID;
    const transactionCount = report?.transactionCount ?? 1;

    const canWriteThread = useOnyxState((state) => {
        if (state[`${ONYXKEYS.COLLECTION.REPORT}${getNonEmptyStringOnyxID(transactionThreadReportID)}`]?.reportID) {
            return false;
        }
        if (isOffline) {
            return true;
        }
        // On Android a filled expense jumps once when the first answer arrives. Online, the native apps keep waiting for that answer, as before.
        if (platform === CONST.PLATFORM.ANDROID || platform === CONST.PLATFORM.IOS) {
            return false;
        }
        // The stored actions can miss expenses that only the count from the server shows, and a linked message is placed with the answer.
        if (transactionCount > 1 || isOpenedAtLinkedMessage) {
            return false;
        }
        // The "New" line and the read are held back only until the first load of the report. A report that is left with one expense
        // after that, for example by merging two expenses, keeps waiting for the answer.
        return !state[`${ONYXKEYS.COLLECTION.RAM_ONLY_REPORT_LOADING_STATE}${getNonEmptyStringOnyxID(reportID)}`]?.hasOnceLoadedReportActions;
    });

    // An expense without a thread uses the fake ID, and the report page creates that thread itself.
    const missingTransactionThreadReportID = canWriteThread && !!transactionThreadReportID && transactionThreadReportID !== CONST.FAKE_REPORT_ID ? transactionThreadReportID : undefined;
    const parentReportActionID = missingTransactionThreadReportID ? reportActions.find((action) => action.childReportID === missingTransactionThreadReportID)?.reportActionID : undefined;

    useEffect(() => {
        if (!missingTransactionThreadReportID || !reportID || !parentReportActionID) {
            return;
        }
        setOptimisticTransactionThread(missingTransactionThreadReportID, reportID, parentReportActionID, policyID);
    }, [missingTransactionThreadReportID, reportID, parentReportActionID, policyID]);
}

export default useOptimisticTransactionThread;
