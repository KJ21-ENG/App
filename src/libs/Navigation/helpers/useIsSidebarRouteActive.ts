import useRootNavigationState from '@hooks/useRootNavigationState';

import {SPLIT_TO_SIDEBAR} from '@libs/Navigation/linkingConfig/RELATIONS';
import type {SplitNavigatorName} from '@libs/Navigation/types';

import type {NavigationState} from '@react-navigation/native';

import {findFocusedRoute} from '@react-navigation/native';

import {getTabState} from './tabNavigatorUtils';

/** Where the app is, as seen from one split navigator. A plain value, so that a navigation which keeps it the same causes no render. */
const SIDEBAR_ROUTE_STATUS = {
    /** Another navigator is the current one */
    OTHER_NAVIGATOR: 'otherNavigator',

    /** This split navigator is the current one and its sidebar route is the focused route */
    SIDEBAR_FOCUSED: 'sidebarFocused',

    /** This split navigator is the current one and one of its other routes is the focused route */
    OTHER_ROUTE_FOCUSED: 'otherRouteFocused',
} as const;

function useIsSidebarRouteActive(splitNavigatorName: SplitNavigatorName, isNarrowLayout: boolean) {
    // The selector must not read isNarrowLayout: its result is only computed again when the navigation state changes
    const sidebarRouteStatus = useRootNavigationState((rootState) => {
        const lastRoute = rootState?.routes.at(-1);
        const tabState = getTabState(lastRoute);
        const currentSplitNavigatorRoute = tabState ? tabState.routes.at(tabState.index ?? 0) : lastRoute;

        if (currentSplitNavigatorRoute?.name !== splitNavigatorName) {
            return SIDEBAR_ROUTE_STATUS.OTHER_NAVIGATOR;
        }

        const focusedRoute = findFocusedRoute(currentSplitNavigatorRoute?.state as NavigationState);
        return focusedRoute?.name === SPLIT_TO_SIDEBAR[splitNavigatorName] ? SIDEBAR_ROUTE_STATUS.SIDEBAR_FOCUSED : SIDEBAR_ROUTE_STATUS.OTHER_ROUTE_FOCUSED;
    });

    if (sidebarRouteStatus === SIDEBAR_ROUTE_STATUS.OTHER_NAVIGATOR) {
        return false;
    }

    // To check if the sidebar is active on a narrow layout, we need to check if the focused route is the sidebar route
    if (isNarrowLayout) {
        return sidebarRouteStatus === SIDEBAR_ROUTE_STATUS.SIDEBAR_FOCUSED;
    }

    // On a wide layout, the sidebar is always focused when the split navigator is opened
    return true;
}

export default useIsSidebarRouteActive;
