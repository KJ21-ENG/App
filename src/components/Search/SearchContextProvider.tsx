import useRootNavigationState from '@hooks/useRootNavigationState';

import {getSearchRootParamsFromRootState} from '@libs/SearchQueryUtils';

import CONST from '@src/CONST';
import {useSplashScreenState} from '@src/SplashScreenStateContext';

import React from 'react';

import SearchQueryProvider from './SearchQueryProvider';
import SearchResultsProvider from './SearchResultsProvider';
import {SearchSelectionProvider, useSyncSelectedReports} from './SearchSelectionProvider';

type SearchContextProps = {
    children: React.ReactNode;
};

/**
 * Keeps the Search context provider tree element structure completely stable across splash hide
 * (preventing React from unmounting/remounting RootStack, TabNavigator, and HomePage) while
 * deferring Peggy query parsing, policy scans, and snapshot subscriptions inside sibling hydrators
 * until after splash hides unless the app booted directly into a Search route.
 */
function SearchContextProvider({children}: SearchContextProps) {
    const {splashScreenState} = useSplashScreenState();
    const isSearchRouteActive = useRootNavigationState((state) => (state ? !!getSearchRootParamsFromRootState(state, false) : false));
    const isActive = splashScreenState === CONST.BOOT_SPLASH_STATE.HIDDEN || isSearchRouteActive;

    return (
        <SearchQueryProvider isActive={isActive}>
            <SearchResultsProvider isActive={isActive}>
                <SearchSelectionProvider>{children}</SearchSelectionProvider>
            </SearchResultsProvider>
        </SearchQueryProvider>
    );
}

export {SearchContextProvider, useSyncSelectedReports};
