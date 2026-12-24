import useUpdateFilterQuery from '@components/Search/hooks/useUpdateFilterQuery';
import {useSearchQueryContext, useSearchSelectionContext} from '@components/Search/SearchContext';

import useNetwork from '@hooks/useNetwork';
import useOnyx from '@hooks/useOnyx';
import useSearchShouldCalculateTotals from '@hooks/useSearchShouldCalculateTotals';

import {markPageRequestedSearch, search, setSearchContext} from '@libs/actions/Search';
import Navigation from '@libs/Navigation/Navigation';
import {hasPendingSearchWrite} from '@libs/pendingSearchWrite';
import {buildQueryStringWithResetFilters, buildSearchQueryJSON, doesQueryMatchSearchContext, hasFiltersChangedFromDefault} from '@libs/SearchQueryUtils';
import {isSearchDataLoaded, isTodoSearch, shouldShowFilter, SKIPPED_SEARCH_FILTERS} from '@libs/SearchUIUtils';

import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';
import type {SearchAdvancedFiltersForm} from '@src/types/form';
import type {SearchAdvancedFiltersKey} from '@src/types/form/SearchAdvancedFiltersForm';
import ObjectUtils from '@src/types/utils/ObjectUtils';

import React, {useState} from 'react';
import Onyx from 'react-native-onyx';

type SearchAdvancedFiltersValue = {
    currentDraftFilters: Partial<SearchAdvancedFiltersForm>;
    shouldShowResetFilters: boolean;
};

type SearchAdvancedFiltersActionValue = {
    setDraftFilters: (values: Partial<SearchAdvancedFiltersForm>) => void;
    applyFilters: () => void;
    resetFilters: () => void;
};

const SearchAdvancedFiltersContext = React.createContext<SearchAdvancedFiltersValue>({
    currentDraftFilters: {},
    shouldShowResetFilters: false,
});

const SearchAdvancedFiltersActionContext = React.createContext<SearchAdvancedFiltersActionValue>({
    setDraftFilters: () => {},
    applyFilters: () => {},
    resetFilters: () => {},
});

type SearchAdvancedFiltersProviderProps = {
    children: React.ReactNode;
};

function SearchAdvancedFiltersProvider({children}: SearchAdvancedFiltersProviderProps) {
    const [searchAdvancedFiltersForm] = useOnyx(ONYXKEYS.FORMS.SEARCH_ADVANCED_FILTERS_FORM);
    const {currentDefaultSearchQueryJSON, currentSearchQueryJSON, currentSearchKey, suggestedSearches} = useSearchQueryContext();
    const {areAllMatchingItemsSelected} = useSearchSelectionContext();
    const {isOffline} = useNetwork();
    const shouldCalculateTotals = useSearchShouldCalculateTotals(currentSearchKey, true, areAllMatchingItemsSelected);
    const {getUpdatedFilterFormValues, getFilterQueryString, setFilterQueryParams} = useUpdateFilterQuery(currentSearchQueryJSON);

    const [values, setValues] = useState<Partial<SearchAdvancedFiltersForm>>(searchAdvancedFiltersForm ?? {});

    /** Sends the search Spend asks for once the panel is gone, so the server already works while it slides away. Spend then joins this request. */
    const requestNewSearch = async () => {
        const newQueryJSON = buildSearchQueryJSON(getFilterQueryString(values));
        // Spend shows live data or keeps its results without a request, or sends other flags with a new search key or trip rooms
        if (
            isOffline ||
            !newQueryJSON ||
            newQueryJSON.hash === currentSearchQueryJSON?.hash ||
            newQueryJSON.type === CONST.SEARCH.DATA_TYPES.TRIP ||
            !currentSearchKey ||
            isTodoSearch(newQueryJSON.recentSearchHash, suggestedSearches) ||
            !doesQueryMatchSearchContext(newQueryJSON, currentDefaultSearchQueryJSON, currentSearchKey)
        ) {
            return;
        }

        const storedResults = await Onyx.get(`${ONYXKEYS.COLLECTION.SNAPSHOT}${newQueryJSON.hash}`);
        if (isSearchDataLoaded(storedResults, newQueryJSON)) {
            return;
        }

        markPageRequestedSearch(newQueryJSON.hash, shouldCalculateTotals);
        search({
            queryJSON: newQueryJSON,
            searchKey: currentSearchKey,
            offset: 0,
            shouldCalculateTotals,
            isLoading: false,
            skipWaitForWrites: hasPendingSearchWrite(),
            shouldSaveRecentSearch: true,
        });
    };

    const applyFilters = () => {
        Navigation.dismissModal({afterTransition: () => setFilterQueryParams(values)});
        requestNewSearch();
    };

    const resetFilters = () => {
        if (!currentSearchQueryJSON) {
            return;
        }

        Navigation.dismissModal({
            afterTransition: () => {
                Navigation.setParams({q: buildQueryStringWithResetFilters(currentSearchQueryJSON, currentDefaultSearchQueryJSON), rawQuery: undefined});
                setSearchContext(false);
            },
        });
    };

    const setDraftFilters = (newValues: Partial<SearchAdvancedFiltersForm>) => {
        setValues((prevValues) => getUpdatedFilterFormValues(prevValues, newValues));
    };

    const searchAdvancedFiltersValue: SearchAdvancedFiltersValue = {
        currentDraftFilters: values,
        shouldShowResetFilters:
            currentDefaultSearchQueryJSON && currentSearchQueryJSON
                ? hasFiltersChangedFromDefault(currentSearchQueryJSON, currentDefaultSearchQueryJSON)
                : !!searchAdvancedFiltersForm &&
                  ObjectUtils.typedKeys<SearchAdvancedFiltersKey, SearchAdvancedFiltersForm[SearchAdvancedFiltersKey]>(searchAdvancedFiltersForm).some((key) =>
                      shouldShowFilter(SKIPPED_SEARCH_FILTERS, key, searchAdvancedFiltersForm?.[key], searchAdvancedFiltersForm?.type),
                  ),
    };

    const searchAdvancedFiltersActionValue: SearchAdvancedFiltersActionValue = {
        applyFilters,
        resetFilters,
        setDraftFilters,
    };

    return (
        <SearchAdvancedFiltersContext.Provider value={searchAdvancedFiltersValue}>
            <SearchAdvancedFiltersActionContext.Provider value={searchAdvancedFiltersActionValue}>{children}</SearchAdvancedFiltersActionContext.Provider>
        </SearchAdvancedFiltersContext.Provider>
    );
}

export default SearchAdvancedFiltersProvider;
export {SearchAdvancedFiltersContext, SearchAdvancedFiltersActionContext};
