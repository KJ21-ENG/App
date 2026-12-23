import {act, fireEvent, render, screen} from '@testing-library/react-native';

import {CurrentUserPersonalDetailsProvider} from '@components/CurrentUserPersonalDetailsProvider';
import HTMLEngineProvider from '@components/HTMLEngineProvider';
import {LocaleContextProvider} from '@components/LocaleContextProvider';
import OnyxListItemProvider from '@components/OnyxListItemProvider';
import ScreenWrapper from '@components/ScreenWrapper';

import type useSearchSelector from '@hooks/useSearchSelector';

import Navigation from '@libs/Navigation/Navigation';

import NewChatPage from '@pages/NewChatPage';

import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';
import ROUTES from '@src/ROUTES';
import KeyboardUtils from '@src/utils/keyboard';

import * as NativeNavigation from '@react-navigation/native';
import React from 'react';
import Onyx from 'react-native-onyx';

import {fakePersonalDetails} from '../utils/LHNTestUtils';
import {translateLocal} from '../utils/TestHelper';
import waitForBatchedUpdatesWithAct from '../utils/waitForBatchedUpdatesWithAct';

const CHAT_REPORT_ID = '101';
const CHAT_ROW_TEST_ID = `${CONST.BASE_LIST_ITEM_TEST_ID}${CHAT_REPORT_ID}`;

/** Stable references, so the page does not see a new list on every render */
const mockRecentReports = [
    {
        text: 'Email Two',
        alternateText: 'email2@test.com',
        login: 'email2@test.com',
        accountID: 2,
        reportID: CHAT_REPORT_ID,
        keyForList: CHAT_REPORT_ID,
        isSelected: false,
    },
];
const mockPersonalDetails: never[] = [];

jest.mock('@react-navigation/native');
jest.mock('@src/libs/Navigation/navigationRef');
jest.mock('@hooks/useSingleExecution', (): unknown => jest.requireActual('@hooks/useSingleExecution/index.ts'));
jest.mock('react-native-permissions', () => ({
    __esModule: true,
    RESULTS: {
        UNAVAILABLE: 'unavailable',
        GRANTED: 'granted',
        LIMITED: 'limited',
        DENIED: 'denied',
        BLOCKED: 'blocked',
    },
    check: jest.fn(() => Promise.resolve('unavailable')),
    request: jest.fn(() => Promise.resolve('unavailable')),
    PERMISSIONS: {
        IOS: {
            CONTACTS: 'ios.permission.CONTACTS',
        },
        ANDROID: {
            READ_CONTACTS: 'android.permission.READ_CONTACTS',
        },
    },
}));

// The real hook with one fixed row: a person the user already has a chat with. How that row is built is not what these tests are about.
jest.mock('@hooks/useSearchSelector', () => {
    const {default: useActualSearchSelector} = jest.requireActual<{default: typeof useSearchSelector}>('@hooks/useSearchSelector');
    function useSearchSelectorWithExistingChat(config: Parameters<typeof useSearchSelector>[0]) {
        const result = useActualSearchSelector(config);
        return {
            ...result,
            areOptionsInitialized: true,
            availableOptions: {...result.availableOptions, recentReports: mockRecentReports, personalDetails: mockPersonalDetails},
        };
    }
    return {__esModule: true, default: useSearchSelectorWithExistingChat};
});

const wrapper = ({children}: {children: React.ReactNode}) => (
    <OnyxListItemProvider>
        <CurrentUserPersonalDetailsProvider>
            <HTMLEngineProvider>
                <LocaleContextProvider>
                    <ScreenWrapper testID="test">{children}</ScreenWrapper>
                </LocaleContextProvider>
            </HTMLEngineProvider>
        </CurrentUserPersonalDetailsProvider>
    </OnyxListItemProvider>
);

async function advanceTimers(duration: number) {
    await act(async () => {
        await jest.advanceTimersByTimeAsync(duration);
    });
}

async function renderPageWithExistingChat() {
    await act(async () => {
        await Onyx.merge(ONYXKEYS.PERSONAL_DETAILS_LIST, fakePersonalDetails);
        await Onyx.merge(ONYXKEYS.SESSION, {accountID: 1, email: 'email1@test.com'});
    });
    render(<NewChatPage />, {wrapper});
    await waitForBatchedUpdatesWithAct();
    expect(await screen.findByTestId(CHAT_ROW_TEST_ID)).toBeOnTheScreen();
}

describe('NewChatPage, picking a person with an existing chat', () => {
    /** The navigation calls in the order they were made. No transition event is ever sent, so nothing here can wait for the end of a slide. */
    let navigationCalls: string[] = [];

    beforeAll(() => {
        Onyx.init({
            keys: ONYXKEYS,
        });
        jest.spyOn(NativeNavigation, 'useRoute').mockReturnValue({key: '', name: ''});
    });

    beforeEach(() => {
        navigationCalls = [];
        jest.spyOn(Navigation, 'isNavigationReady').mockResolvedValue(undefined);
        jest.spyOn(Navigation, 'dismissModal').mockImplementation(() => {
            navigationCalls.push('dismissModal');
        });
        jest.spyOn(Navigation, 'navigate').mockImplementation((route) => {
            navigationCalls.push(`navigate ${route}`);
        });
        jest.useFakeTimers();
    });

    afterEach(async () => {
        jest.useRealTimers();
        jest.clearAllMocks();
        await act(async () => {
            await Onyx.clear();
        });
        await waitForBatchedUpdatesWithAct();
    });

    it('closes the panel and opens the chat in the next tick, without waiting for the slide to end', async () => {
        // Given the list with a person the user already has a chat with
        await renderPageWithExistingChat();

        // When that row is pressed
        fireEvent.press(screen.getByTestId(CHAT_ROW_TEST_ID));

        // Then the panel is told to close first, so it is out of the navigation state (and the browser history) before the chat is added
        expect(navigationCalls).toEqual(['dismissModal']);

        // And the chat opens one tick later, although the slide has not ended
        await advanceTimers(1);
        expect(navigationCalls).toEqual(['dismissModal', `navigate ${ROUTES.REPORT_WITH_ID.getRoute(CHAT_REPORT_ID)}`]);

        // And it does not open a second time once the limit for a slide has passed
        await advanceTimers(CONST.MAX_TRANSITION_START_WAIT_MS);
        expect(navigationCalls).toHaveLength(2);
    });

    it('starts to close the keyboard but does not wait for it', async () => {
        // Given an open keyboard that never reports that it is gone
        await renderPageWithExistingChat();
        const dismissKeyboardSpy = jest.spyOn(KeyboardUtils, 'dismiss').mockReturnValueOnce(new Promise<void>(() => {}));

        // When the row is pressed
        fireEvent.press(screen.getByTestId(CHAT_ROW_TEST_ID));
        await advanceTimers(1);

        // Then the keyboard is closed and the chat opens anyway
        expect(dismissKeyboardSpy).toHaveBeenCalledTimes(1);
        expect(navigationCalls).toEqual(['dismissModal', `navigate ${ROUTES.REPORT_WITH_ID.getRoute(CHAT_REPORT_ID)}`]);
    });

    it('still does not open the chat while a group is being put together', async () => {
        // Given a group with one member
        await renderPageWithExistingChat();
        fireEvent.press(screen.getByText(translateLocal('newChatPage.addToGroup')));

        // When the row of a person with an existing chat is pressed
        fireEvent.press(screen.getByTestId(CHAT_ROW_TEST_ID));
        await advanceTimers(CONST.MAX_TRANSITION_START_WAIT_MS);

        // Then the press is about the group, and no chat opens
        expect(navigationCalls).toEqual([]);
    });
});
