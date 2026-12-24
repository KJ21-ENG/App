import {act, renderHook} from '@testing-library/react-native';

import type {SearchQueryJSON} from '@components/Search/types';

import Navigation from '@libs/Navigation/Navigation';
import {buildQueryStringWithResetFilters, buildSearchQueryJSON} from '@libs/SearchQueryUtils';

import SearchAdvancedFiltersProvider, {SearchAdvancedFiltersActionContext, SearchAdvancedFiltersContext} from '@pages/Search/SearchAdvancedFiltersProvider';

import CONST from '@src/CONST';
import type {SearchAdvancedFiltersForm} from '@src/types/form';

import {useContext} from 'react';

const mockUseOnyx = jest.fn<[Partial<SearchAdvancedFiltersForm> | undefined], []>();

jest.mock('@hooks/useOnyx', () => ({
    __esModule: true,
    default: () => mockUseOnyx(),
}));

const mockGetUpdatedFilterFormValues = jest.fn((current: Record<string, unknown>, next: Record<string, unknown>) => ({...current, ...next}));
const mockSetFilterQueryParams = jest.fn();

jest.mock('@components/Search/hooks/useUpdateFilterQuery', () => ({
    __esModule: true,
    default: () => ({getUpdatedFilterFormValues: mockGetUpdatedFilterFormValues, setFilterQueryParams: mockSetFilterQueryParams}),
}));

const mockUseSearchQueryContext = jest.fn<QueryContext, []>();

jest.mock('@components/Search/SearchContext', () => ({
    useSearchQueryContext: () => mockUseSearchQueryContext(),
}));

const mockSetSearchContext = jest.fn<void, unknown[]>();

jest.mock('@libs/actions/Search', () => ({
    setSearchContext: (...args: unknown[]) => mockSetSearchContext(...args),
}));

jest.mock('@libs/Navigation/Navigation');

function useFilters() {
    return {...useContext(SearchAdvancedFiltersContext), ...useContext(SearchAdvancedFiltersActionContext)};
}

function renderProvider() {
    return renderHook(useFilters, {wrapper: SearchAdvancedFiltersProvider});
}

type QueryContext = {
    currentSearchQueryJSON: SearchQueryJSON | undefined;
    currentDefaultSearchQueryJSON: SearchQueryJSON | undefined;
};

/** The filters reach Spend one tick after the panel was told to close. */
function runNextTick() {
    jest.advanceTimersByTime(1);
}

function mockOnyxForm(form: Partial<SearchAdvancedFiltersForm> | undefined) {
    mockUseOnyx.mockReturnValue([form]);
}

function mockQueryContext(context: Partial<QueryContext>) {
    mockUseSearchQueryContext.mockReturnValue({
        currentSearchQueryJSON: undefined,
        currentDefaultSearchQueryJSON: undefined,
        ...context,
    });
}

describe('SearchAdvancedFiltersProvider', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        mockUseOnyx.mockReset();
        mockUseSearchQueryContext.mockReset();
        mockGetUpdatedFilterFormValues.mockClear();
        mockSetFilterQueryParams.mockClear();
        mockSetSearchContext.mockClear();
        jest.mocked(Navigation.setParams).mockClear();
        // The slide of the closing panel never ends here, so anything that waits for it never runs.
        jest.mocked(Navigation.dismissModal).mockReset();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    describe('shouldShowResetFilters', () => {
        it('is true when the default query filters differ from the current query filters', () => {
            mockOnyxForm({type: CONST.SEARCH.DATA_TYPES.EXPENSE});
            mockQueryContext({
                currentDefaultSearchQueryJSON: buildSearchQueryJSON(`type:${CONST.SEARCH.DATA_TYPES.EXPENSE} merchant:Amazon`),
                currentSearchQueryJSON: buildSearchQueryJSON(`type:${CONST.SEARCH.DATA_TYPES.EXPENSE} merchant:Amazon category:Food`),
            });

            const {result} = renderProvider();

            expect(result.current.shouldShowResetFilters).toBe(true);
        });

        it('is false when the default query filters equal the current query filters', () => {
            mockOnyxForm({type: CONST.SEARCH.DATA_TYPES.EXPENSE});
            mockQueryContext({
                currentDefaultSearchQueryJSON: buildSearchQueryJSON(`type:${CONST.SEARCH.DATA_TYPES.EXPENSE} merchant:Amazon`),
                currentSearchQueryJSON: buildSearchQueryJSON(`type:${CONST.SEARCH.DATA_TYPES.EXPENSE} merchant:Amazon`),
            });

            const {result} = renderProvider();

            expect(result.current.shouldShowResetFilters).toBe(false);
        });

        it('is false when the queries differ only by the keyword', () => {
            mockOnyxForm({type: CONST.SEARCH.DATA_TYPES.EXPENSE});
            mockQueryContext({
                currentDefaultSearchQueryJSON: buildSearchQueryJSON(`type:${CONST.SEARCH.DATA_TYPES.EXPENSE} merchant:Amazon`),
                currentSearchQueryJSON: buildSearchQueryJSON(`type:${CONST.SEARCH.DATA_TYPES.EXPENSE} merchant:Amazon coffee`),
            });

            const {result} = renderProvider();

            expect(result.current.shouldShowResetFilters).toBe(false);
        });

        it('is true when there is no default query JSON and non-type filter is applied', () => {
            mockOnyxForm({type: CONST.SEARCH.DATA_TYPES.EXPENSE, merchant: 'Amazon'});
            mockQueryContext({currentDefaultSearchQueryJSON: undefined});

            const {result} = renderProvider();

            expect(result.current.shouldShowResetFilters).toBe(true);
        });

        it('is false when there is no default query JSON and only the type filter is applied', () => {
            mockOnyxForm({type: CONST.SEARCH.DATA_TYPES.EXPENSE});
            mockQueryContext({currentDefaultSearchQueryJSON: undefined});

            const {result} = renderProvider();

            expect(result.current.shouldShowResetFilters).toBe(false);
        });

        it('is false when there is no default query JSON and no filters', () => {
            mockOnyxForm(undefined);
            mockQueryContext({currentDefaultSearchQueryJSON: undefined});

            const {result} = renderProvider();

            expect(result.current.shouldShowResetFilters).toBe(false);
        });
    });

    describe('applyFilters', () => {
        it('closes the panel first and sets the filters in the next tick, without waiting for the slide to end', () => {
            // Given the panel with a stored filter
            const form = {type: CONST.SEARCH.DATA_TYPES.EXPENSE, merchant: 'Amazon'};
            mockOnyxForm(form);
            mockQueryContext({});
            const {result} = renderProvider();

            // When the filters are applied
            result.current.applyFilters();

            // Then only the panel closes at first, so it starts to move before Spend renders the new search
            expect(Navigation.dismissModal).toHaveBeenCalledTimes(1);
            expect(mockSetFilterQueryParams).not.toHaveBeenCalled();

            // And the filters are set one tick later, although the slide has not ended
            runNextTick();
            expect(mockSetFilterQueryParams).toHaveBeenCalledTimes(1);
            expect(mockSetFilterQueryParams).toHaveBeenCalledWith(form);
        });

        it('sets the filters that were changed in the panel', () => {
            mockOnyxForm({type: CONST.SEARCH.DATA_TYPES.EXPENSE, merchant: 'Amazon'});
            mockQueryContext({});
            const {result} = renderProvider();

            act(() => {
                result.current.setDraftFilters({merchant: 'Uber'});
            });
            result.current.applyFilters();
            runNextTick();

            expect(mockSetFilterQueryParams).toHaveBeenCalledWith({type: CONST.SEARCH.DATA_TYPES.EXPENSE, merchant: 'Uber'});
        });
    });

    describe('resetFilters', () => {
        function parseQuery(query: string) {
            const queryJSON = buildSearchQueryJSON(query);
            if (!queryJSON) {
                throw new Error('Failed to parse query string');
            }
            return queryJSON;
        }

        const currentSearchQueryJSON = parseQuery(`type:${CONST.SEARCH.DATA_TYPES.EXPENSE} merchant:Amazon category:Food`);

        it('navigates to the query the filters reset to', () => {
            mockOnyxForm({type: CONST.SEARCH.DATA_TYPES.EXPENSE});
            const currentDefaultSearchQueryJSON = parseQuery(`type:${CONST.SEARCH.DATA_TYPES.EXPENSE} merchant:Amazon`);
            mockQueryContext({currentDefaultSearchQueryJSON, currentSearchQueryJSON});

            const {result} = renderProvider();
            result.current.resetFilters();
            expect(Navigation.dismissModal).toHaveBeenCalledTimes(1);
            expect(Navigation.setParams).not.toHaveBeenCalled();

            runNextTick();
            expect(Navigation.setParams).toHaveBeenCalledWith({q: buildQueryStringWithResetFilters(currentSearchQueryJSON, currentDefaultSearchQueryJSON), rawQuery: undefined});
            expect(mockSetSearchContext).toHaveBeenCalledWith(false);
        });

        it('navigates to the query the filters reset to when there is no default query', () => {
            mockOnyxForm({type: CONST.SEARCH.DATA_TYPES.EXPENSE});
            mockQueryContext({currentDefaultSearchQueryJSON: undefined, currentSearchQueryJSON});

            const {result} = renderProvider();
            result.current.resetFilters();
            expect(Navigation.dismissModal).toHaveBeenCalledTimes(1);
            expect(Navigation.setParams).not.toHaveBeenCalled();

            runNextTick();
            expect(Navigation.setParams).toHaveBeenCalledWith({q: buildQueryStringWithResetFilters(currentSearchQueryJSON, undefined), rawQuery: undefined});
            expect(mockSetSearchContext).toHaveBeenCalledWith(false);
        });

        it('does nothing when there is no current query', () => {
            mockOnyxForm({type: CONST.SEARCH.DATA_TYPES.INVOICE});
            mockQueryContext({currentSearchQueryJSON: undefined});

            const {result} = renderProvider();
            result.current.resetFilters();
            runNextTick();

            expect(Navigation.dismissModal).not.toHaveBeenCalled();
            expect(Navigation.setParams).not.toHaveBeenCalled();
            expect(mockSetSearchContext).not.toHaveBeenCalled();
        });
    });
});
