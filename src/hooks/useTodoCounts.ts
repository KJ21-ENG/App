import {getTodosReportsAndTransactions, isEmptySubmitReport, sortTodoReportsBySearchOrder} from '@libs/TodosUtils';

import CONST from '@src/CONST';
import type {Report} from '@src/types/onyx';

import {useRef} from 'react';

import useTodoClassificationParams from './useTodoClassificationParams';

type TodoCounts = {
    [CONST.SEARCH.SEARCH_KEYS.SUBMIT]: number;
    [CONST.SEARCH.SEARCH_KEYS.APPROVE]: number;
    [CONST.SEARCH.SEARCH_KEYS.PAY]: number;
    [CONST.SEARCH.SEARCH_KEYS.EXPORT]: number;
};

/** Each to-do bucket's report IDs, in the order its Spend search lists them */
type TodoReportIDs = {
    [CONST.SEARCH.SEARCH_KEYS.SUBMIT]: string[];
    [CONST.SEARCH.SEARCH_KEYS.APPROVE]: string[];
    [CONST.SEARCH.SEARCH_KEYS.PAY]: string[];
    [CONST.SEARCH.SEARCH_KEYS.EXPORT]: string[];
};

type TodoCountsResult = {counts: TodoCounts; reportIDs: TodoReportIDs};

function getSortedReportIDs(reports: Report[]): string[] {
    return sortTodoReportsBySearchOrder(reports).map((report) => report.reportID);
}

function areReportIDListsEqual(a: string[], b: string[]): boolean {
    return a.length === b.length && a.every((reportID, index) => reportID === b.at(index));
}

const TODO_KEYS = [CONST.SEARCH.SEARCH_KEYS.SUBMIT, CONST.SEARCH.SEARCH_KEYS.APPROVE, CONST.SEARCH.SEARCH_KEYS.PAY, CONST.SEARCH.SEARCH_KEYS.EXPORT] as const;

type TodoReports = {
    reportsToSubmit: Report[];
    reportsToApprove: Report[];
    reportsToPay: Report[];
    reportsToExport: Report[];
};

function getTodoCounts({reportsToSubmit, reportsToApprove, reportsToPay, reportsToExport}: TodoReports): TodoCounts {
    return {
        [CONST.SEARCH.SEARCH_KEYS.SUBMIT]: reportsToSubmit.length,
        [CONST.SEARCH.SEARCH_KEYS.APPROVE]: reportsToApprove.length,
        [CONST.SEARCH.SEARCH_KEYS.PAY]: reportsToPay.length,
        [CONST.SEARCH.SEARCH_KEYS.EXPORT]: reportsToExport.length,
    };
}

/**
 * Computes live to-do report counts and each bucket's report IDs, in the order its Spend search lists them.
 * Runs the to-do classification on demand from live Onyx data, only while a consumer is mounted, replacing the
 * always-on TODOS derived value for count consumers.
 *
 * Pass `enabled: false` to freeze the hook: while disabled it skips the expensive classification and returns the
 * last computed result, so e.g. an unfocused screen stops recomputing to-do counts on background Onyx writes.
 * Home excludes empty submission reports because they cannot be submitted; Spend keeps them discoverable in Drafts.
 */
function useTodoCounts(enabled = true, shouldExcludeEmptySubmitReports = false): TodoCountsResult {
    const todoClassificationParams = useTodoClassificationParams();

    // Holds the most recent result so a frozen (inactive) consumer can keep returning it without recomputing
    // and without forcing a render-phase setState double-render on initial mount.
    const frozenRef = useRef<TodoCountsResult | null>(null);

    // While frozen, reuse the last captured result and skip the expensive classification below.
    // eslint-disable-next-line react-hooks/refs -- intentional render-time cache read to avoid synchronous setState double-renders
    if (!enabled && frozenRef.current) {
        // eslint-disable-next-line react-hooks/refs
        return frozenRef.current;
    }

    const {reportsToSubmit, reportsToApprove, reportsToPay, reportsToExport, transactionsByReportID} = getTodosReportsAndTransactions(todoClassificationParams);
    const submitReports = shouldExcludeEmptySubmitReports
        ? reportsToSubmit.filter((report) => !isEmptySubmitReport(CONST.SEARCH.SEARCH_KEYS.SUBMIT, report.reportID, transactionsByReportID))
        : reportsToSubmit;

    const counts = getTodoCounts({reportsToSubmit: submitReports, reportsToApprove, reportsToPay, reportsToExport});

    const reportIDs: TodoReportIDs = {
        [CONST.SEARCH.SEARCH_KEYS.SUBMIT]: getSortedReportIDs(submitReports),
        [CONST.SEARCH.SEARCH_KEYS.APPROVE]: getSortedReportIDs(reportsToApprove),
        [CONST.SEARCH.SEARCH_KEYS.PAY]: getSortedReportIDs(reportsToPay),
        [CONST.SEARCH.SEARCH_KEYS.EXPORT]: getSortedReportIDs(reportsToExport),
    };

    const value = {counts, reportIDs};

    // eslint-disable-next-line react-hooks/refs
    const prev = frozenRef.current;
    const hasChanged = !prev || TODO_KEYS.some((key) => prev.counts[key] !== counts[key] || !areReportIDListsEqual(prev.reportIDs[key], reportIDs[key]));
    if (hasChanged) {
        // eslint-disable-next-line react-hooks/refs
        frozenRef.current = value;
        return value;
    }

    // Nothing changed — return the previously stored object so consumers keep a stable reference and
    // memoized children don't re-render on unrelated Onyx writes to the subscribed collections.
    return prev;
}

export default useTodoCounts;
export {getTodoCounts, TODO_KEYS};
export type {TodoCounts};
