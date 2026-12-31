/**
 * Locates the tab state when the Spend tab already holds the search its button would open.
 */
import {getTabState} from '@libs/Navigation/helpers/tabNavigatorUtils';
import {buildSearchQueryJSON, buildSearchQueryString, isSearchRootParams} from '@libs/SearchQueryUtils';

import NAVIGATORS from '@src/NAVIGATORS';
import SCREENS from '@src/SCREENS';

import type {NavigationState} from '@react-navigation/native';

/** Returns undefined when the button has to open a route: Spend is not mounted in the tabs on top, or it shows another page or a query that is not in its normal form. */
function getReusableSearchTabStateKey(rootState: NavigationState): string | undefined {
    const tabState = getTabState(rootState.routes.at(rootState.index));
    const searchState = tabState?.routes.findLast((route) => route.name === NAVIGATORS.SEARCH_FULLSCREEN_NAVIGATOR)?.state;
    const searchRoute = searchState?.routes.at(searchState.index ?? -1);

    if (searchRoute?.name !== SCREENS.SEARCH.ROOT || !isSearchRootParams(searchRoute.params)) {
        return undefined;
    }

    const queryJSON = buildSearchQueryJSON(searchRoute.params.q);
    return queryJSON && buildSearchQueryString(queryJSON) === searchRoute.params.q ? tabState?.key : undefined;
}

export default getReusableSearchTabStateKey;
