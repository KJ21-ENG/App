import {act, render, renderHook} from '@testing-library/react-native';

import useResponsiveLayout from '@hooks/useResponsiveLayout';

import getIsNarrowLayout from '@libs/getIsNarrowLayout';
import navigationRef from '@libs/Navigation/navigationRef';

import SearchAdvancedFiltersProvider, {SearchAdvancedFiltersActionContext} from '@pages/Search/SearchAdvancedFiltersProvider';

import CONST from '@src/CONST';
import NAVIGATORS from '@src/NAVIGATORS';
import ONYXKEYS from '@src/ONYXKEYS';
import SCREENS from '@src/SCREENS';

import {TabActions} from '@react-navigation/native';
import React, {useContext} from 'react';
import Onyx from 'react-native-onyx';

import TestNavigationContainer from '../utils/TestNavigationContainer';

jest.mock('@hooks/useResponsiveLayout', () => jest.fn());
jest.mock('@libs/getIsNarrowLayout', () => jest.fn());

jest.mock('@pages/inbox/sidebar/NavigationTabBarAvatar');

const SPEND_TAB_INDEX = 2;

async function advanceTimers(duration: number) {
    await act(async () => {
        await jest.advanceTimersByTimeAsync(duration);
    });
}

/** Spend with the filter panel over it, and the actions of the panel */
async function renderFilterPanelOverSpend() {
    render(
        <TestNavigationContainer
            initialState={{
                index: 1,
                routes: [
                    {
                        name: NAVIGATORS.TAB_NAVIGATOR,
                        state: {
                            index: SPEND_TAB_INDEX,
                            routes: [
                                {name: SCREENS.HOME},
                                {name: NAVIGATORS.REPORTS_SPLIT_NAVIGATOR},
                                {name: NAVIGATORS.SEARCH_FULLSCREEN_NAVIGATOR, state: {index: 0, routes: [{name: SCREENS.SEARCH.ROOT, params: {q: 'type:expense'}}]}},
                                {name: SCREENS.INSIGHTS},
                                {name: NAVIGATORS.SETTINGS_SPLIT_NAVIGATOR},
                                {name: NAVIGATORS.WORKSPACE_NAVIGATOR},
                            ],
                        },
                    },
                    {name: NAVIGATORS.RIGHT_MODAL_NAVIGATOR, state: {index: 0, routes: [{name: SCREENS.RIGHT_MODAL.SETTINGS}]}},
                ],
            }}
        />,
    );
    const {result} = renderHook(() => useContext(SearchAdvancedFiltersActionContext), {wrapper: SearchAdvancedFiltersProvider});
    await advanceTimers(0);
    return result;
}

function getRootRouteNames() {
    return navigationRef.getRootState().routes.map((route) => route.name);
}

function getSpendRoute() {
    return navigationRef.getRootState().routes.at(0)?.state?.routes.at(SPEND_TAB_INDEX)?.state?.routes.at(-1);
}

describe('Applying the filters of the Spend filter panel', () => {
    beforeAll(() => {
        Onyx.init({keys: ONYXKEYS});
    });

    beforeEach(() => {
        jest.useFakeTimers();
        jest.mocked(getIsNarrowLayout).mockReturnValue(true);
        jest.mocked(useResponsiveLayout).mockReturnValue({...CONST.NAVIGATION_TESTS.DEFAULT_USE_RESPONSIVE_LAYOUT_VALUE, shouldUseNarrowLayout: true, isSmallScreenWidth: true});
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('gives the new query to Spend and not to the panel, one tick after the panel closes', async () => {
        // Given the filter panel over Spend with a changed filter
        const filters = await renderFilterPanelOverSpend();
        act(() => {
            filters.current.setDraftFilters({type: CONST.SEARCH.DATA_TYPES.EXPENSE, merchant: 'Amazon'});
        });

        // When the filters are applied
        act(() => {
            filters.current.applyFilters();
        });

        // Then the panel is gone from the navigation state before the query changes
        expect(getRootRouteNames()).toEqual([NAVIGATORS.TAB_NAVIGATOR]);
        expect(getSpendRoute()).toHaveProperty('params.q', 'type:expense');

        // And Spend has the new query in the next tick
        await advanceTimers(1);
        expect(getSpendRoute()?.name).toBe(SCREENS.SEARCH.ROOT);
        expect(getSpendRoute()).toHaveProperty('params.q', 'type:expense merchant*:Amazon');
    });

    it('keeps the filters when the user leaves Spend while the panel is still sliding away', async () => {
        // Given filters that were just applied
        const filters = await renderFilterPanelOverSpend();
        act(() => {
            filters.current.setDraftFilters({type: CONST.SEARCH.DATA_TYPES.EXPENSE, merchant: 'Amazon'});
        });
        act(() => {
            filters.current.applyFilters();
        });
        await advanceTimers(1);

        // When the user opens another tab before the slide has ended
        act(() => {
            navigationRef.dispatch(TabActions.jumpTo(SCREENS.HOME));
        });
        await advanceTimers(CONST.MAX_TRANSITION_START_WAIT_MS + CONST.MAX_TRANSITION_DURATION_MS);

        // Then the new query is on Spend, and not on the page that is in front now
        expect(getSpendRoute()).toHaveProperty('params.q', 'type:expense merchant*:Amazon');
        expect(navigationRef.getCurrentRoute()?.name).toBe(SCREENS.HOME);
        expect(navigationRef.getCurrentRoute()).not.toHaveProperty('params.q');
    });
});
