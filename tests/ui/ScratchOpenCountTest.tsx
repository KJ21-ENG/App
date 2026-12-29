import {act, render, screen} from '@testing-library/react-native';

import OnyxListItemProvider from '@components/OnyxListItemProvider';

import type Navigation from '@libs/Navigation/Navigation';
import navigationRef from '@libs/Navigation/navigationRef';
import {setHasRadio} from '@libs/NetworkState';

import {ActionListContext} from '@pages/inbox/ActionListContext';
import {ReactionListContext} from '@pages/inbox/ReactionListContext';
import ReportActionsList from '@pages/inbox/report/ReportActionsList';
import {AttachmentModalContextProvider} from '@pages/media/AttachmentModalScreen/AttachmentModalContext';

import ComposeProviders from '@src/components/ComposeProviders';
import {LocaleContextProvider} from '@src/components/LocaleContextProvider';
import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';
import type {ReportAction, ReportActions} from '@src/types/onyx';

import {NavigationContainer} from '@react-navigation/native';
import {Profiler} from 'react';
import Onyx from 'react-native-onyx';
import {makeMutable} from 'react-native-reanimated';

import * as ReportTestUtils from '../utils/ReportTestUtils';
import * as TestHelper from '../utils/TestHelper';
import waitForBatchedUpdates from '../utils/waitForBatchedUpdates';
import wrapOnyxWithWaitForBatchedUpdates from '../utils/wrapOnyxWithWaitForBatchedUpdates';

const mockedNavigate = jest.fn();

jest.mock('@react-navigation/native', () => {
    const actualNav = jest.requireActual<typeof Navigation>('@react-navigation/native');
    return {
        ...actualNav,
        useRoute: () => ({key: 'k', name: 'Report', params: {}}),
        usePreventRemove: () => {},
        useFocusEffect: () => {},
        useNavigation: () => ({navigate: mockedNavigate, addListener: () => () => {}, isFocused: () => true, getState: () => ({routes: [], index: 0}), getParent: () => undefined, setOptions: () => {}, dispatch: () => {}}),
        useIsFocused: () => true,
    };
});

const mockMarkers: Array<string | null> = [];
jest.mock('@hooks/useUnreadMarker', () => {
    const actual = jest.requireActual<{default: (params: unknown) => {unreadMarkerReportActionID: string | null}}>('@hooks/useUnreadMarker');
    return {
        __esModule: true,
        ...actual,
        default: (params: unknown) => {
            const result = actual.default(params);
            mockMarkers.push(result.unreadMarkerReportActionID);
            return result;
        },
    };
});

beforeAll(() =>
    Onyx.init({
        keys: ONYXKEYS,
        evictableKeys: [ONYXKEYS.COLLECTION.REPORT_ACTIONS],
    }),
);

const mockOnLayout = jest.fn();
// Built via a function so the value isn't an inline literal the context-split lint rule would flag; these are all refs/accessors with no re-render concern.
function buildActionListContextValue() {
    return {
        scrollOffsetRef: {current: 0},
        scrollMetricsSV: makeMutable({offset: 0, distanceToOldestEnd: 0, distanceToNewestEnd: 0, viewportHeight: 0}),
        syncScrollSharedValues: () => {},
        collapsedHeaderHeightSV: makeMutable(0),
        getScrollOffset: () => 0,
        registerListRef: () => {},
        getListRef: () => null,
    };
}
const actionListContextValue = buildActionListContextValue();
const mockReactionListContextValue = {
    showReactionList: () => {},
    hideReactionList: () => {},
    isActiveReportAction: () => false,
};

const TEST_USER_ACCOUNT_ID = 1;
const TEST_USER_LOGIN = 'test@test.com';
const REPORT_ID = '1';

const signUpWithTestUser = () => {
    TestHelper.signInWithTestUser(TEST_USER_ACCOUNT_ID, TEST_USER_LOGIN);
};

const pad = (n: number) => String(n).padStart(2, '0');
const at = (i: number) => `2026-12-2${i < 480 ? 7 : 9} ${pad(Math.floor(i / 60) % 24)}:${pad(i % 60)}:00.000`;
const sortedReportActions = ReportTestUtils.getMockedSortedReportActions(500).map((action, index) => ({...action, created: at(499 - index)}));
const reportActions: ReportActions = Object.fromEntries(sortedReportActions.map((action: ReportAction) => [action.reportActionID, action]));
const report = ReportTestUtils.createMockReport({
    reportID: REPORT_ID,
    parentReportID: '2',
    parentReportActionID: 'iou',
    lastReadTime: '2026-12-28 00:00:00.000',
    lastVisibleActionCreated: sortedReportActions.at(0)?.created,
});
const parentAction = {
    reportActionID: 'iou',
    reportID: '2',
    actionName: CONST.REPORT.ACTIONS.TYPE.IOU,
    created: '2026-12-26 00:00:00.000',
    actorAccountID: 1,
    childReportID: REPORT_ID,
    message: [{type: 'COMMENT', html: 'x', text: 'x'}],
    originalMessage: {type: CONST.IOU.REPORT_ACTION_TYPE.CREATE, IOUTransactionID: 't1', IOUReportID: '2', amount: 1000, currency: 'USD'},
} as unknown as ReportAction;

beforeEach(async () => {
    // Initialize the network key for OfflineWithFeedback
    setHasRadio(false);
    wrapOnyxWithWaitForBatchedUpdates(Onyx);
    // Pre-seed the locale so LocaleContextProvider's mount effect is a no-op (setLocale early-returns),
    // avoiding post-mount Onyx writes that would re-render outside act().
    await act(async () => {
        signUpWithTestUser();
        await Onyx.merge(ONYXKEYS.NVP_PREFERRED_LOCALE, CONST.LOCALES.DEFAULT);

        // Seed the report under test: the report, its 500 actions, and a settled loading state.
        await Onyx.set(`${ONYXKEYS.COLLECTION.REPORT}${REPORT_ID}`, report);
        await Onyx.set(`${ONYXKEYS.COLLECTION.REPORT_ACTIONS}${REPORT_ID}`, reportActions);
        await Onyx.set(`${ONYXKEYS.COLLECTION.REPORT}2`, {reportID: '2', type: CONST.REPORT.TYPE.EXPENSE, ownerAccountID: 1} as never);
        await Onyx.set(`${ONYXKEYS.COLLECTION.REPORT_ACTIONS}2`, {iou: parentAction});
        await Onyx.set(`${ONYXKEYS.COLLECTION.TRANSACTION}t1`, {transactionID: 't1', reportID: '2', amount: 1000, currency: 'USD', merchant: 'M', created: '2026-12-26'} as never);
        await Onyx.set(`${ONYXKEYS.COLLECTION.RAM_ONLY_REPORT_LOADING_STATE}${REPORT_ID}`, {
            isLoadingInitialReportActions: false,
            hasOnceLoadedReportActions: false,
            isLoadingOlderReportActions: false,
            hasLoadingOlderReportActionsError: false,
            isLoadingNewerReportActions: false,
            hasLoadingNewerReportActionsError: false,
        });
        await waitForBatchedUpdates();
    });
});

afterEach(async () => {
    // Await the clear so its broadcasts settle in teardown instead of leaking into the next test.
    await Onyx.clear();
    await waitForBatchedUpdates();
});

// Mirror the production data flow (usePaginatedReportActions): the body reads REPORT_ACTIONS from Onyx and
// sorts inside a useOnyx selector, then runs it through the real continuous-chain pagination and the
// visibility filter.
function ReportActionsListWrapper() {
    return (
        <NavigationContainer ref={navigationRef}>
            <ComposeProviders components={[OnyxListItemProvider, LocaleContextProvider, AttachmentModalContextProvider]}>
                <ReactionListContext.Provider value={mockReactionListContextValue}>
                    <ActionListContext.Provider value={actionListContextValue}>
                        <ReportActionsList
                            reportID={REPORT_ID}
                            onLayout={mockOnLayout}
                        />
                    </ActionListContext.Provider>
                </ReactionListContext.Provider>
            </ComposeProviders>
        </NavigationContainer>
    );
}

test('count', async () => {
    const runs: Array<{commits: number; ms: number; first: number}> = [];
    for (let i = 0; i < 45; i++) {
        const commits: number[] = [];
        mockMarkers.length = 0;
        const start = jest.getRealSystemTime();
        const {unmount} = render(
            <Profiler
                id="list"
                onRender={() => commits.push(jest.getRealSystemTime() - start)}
            >
                <ReportActionsListWrapper />
            </Profiler>,
        );
        await screen.findByTestId('report-actions-list');
        await act(async () => {
            await waitForBatchedUpdates();
        });
        if (i === 0) {
            process.stderr.write(`SCRATCH markers=${mockMarkers.join('|')} nodes=${JSON.stringify(screen.toJSON()).length}\n`);
        }
        runs.push({commits: commits.length, ms: commits.at(-1) ?? 0, first: commits.at(0) ?? 0});
        unmount();
        await act(async () => {
            await Onyx.merge(`${ONYXKEYS.COLLECTION.REPORT}${REPORT_ID}`, {lastReadTime: '2026-12-28 00:00:00.000'});
            await waitForBatchedUpdates();
        });
    }
    const warm = runs.slice(15);
    const median = (values: number[]) => [...values].sort((x, y) => x - y).at(Math.floor(values.length / 2)) ?? 0;
    process.stderr.write(
        `SCRATCH hookCalls=${mockMarkers.length} commits=${warm.map((r) => r.commits).join(',')} all_ms=${warm.map((r) => r.ms).join(',')} median_ms=${median(warm.map((r) => r.ms)).toFixed(1)} median_first_ms=${median(warm.map((r) => r.first)).toFixed(1)}\n`,
    );
    expect(runs).toHaveLength(45);
}, 240000);
