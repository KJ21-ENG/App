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

function SearchContextProvider({children}: SearchContextProps) {
    const {splashScreenState} = useSplashScreenState();
    const isSearchRouteActive = useRootNavigationState((state) => !!getSearchRootParamsFromRootState(state, false));
    const isSplashHidden = splashScreenState === CONST.BOOT_SPLASH_STATE.HIDDEN;

    // Defer Peggy query parsing, suggested search visibility scans, and cached snapshot reads
    // until after splash hides unless the user booted directly into Search.
    if (!isSplashHidden && !isSearchRouteActive) {
        return children;
    }

    return (
        <SearchQueryProvider>
            <SearchResultsProvider>
                <SearchSelectionProvider>{children}</SearchSelectionProvider>
            </SearchResultsProvider>
        </SearchQueryProvider>
    );
}

export {SearchContextProvider, useSyncSelectedReports};
