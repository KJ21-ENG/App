import getIsNarrowLayout from '@libs/getIsNarrowLayout';
import Navigation from '@libs/Navigation/Navigation';
import navigationRef from '@libs/Navigation/navigationRef';
import TransitionTracker from '@libs/Navigation/TransitionTracker';
import {isRecord} from '@libs/ObjectUtils';
import isDefaultOwnQuery from '@libs/SearchOwnQueryUtils';
import {buildCannedSearchQuery, buildSearchQueryJSON, getSearchRootParamsFromRootState, isDefaultExpenseReportsQuery} from '@libs/SearchQueryUtils';

import CONST from '@src/CONST';
import NAVIGATORS from '@src/NAVIGATORS';
import type {Route} from '@src/ROUTES';
import ROUTES, {DYNAMIC_ROUTES} from '@src/ROUTES';
import SCREENS from '@src/SCREENS';

import type {EventArg, NavigationAction} from '@react-navigation/native';

import type {LinkToOptions} from './linkTo/types';

import createDynamicRoute from './dynamicRoutesUtils/createDynamicRoute';
import getTopmostFullScreenRoute from './getTopmostFullScreenRoute';
import isSearchTopmostFullScreenRoute from './isSearchTopmostFullScreenRoute';

/** Whether the panel opened by navigateOverReports still has the previous page behind it instead of Reports. */
let isReportsPagePending = false;

function getReportsRootQuery() {
    return buildCannedSearchQuery({type: CONST.SEARCH.DATA_TYPES.EXPENSE_REPORT});
}

function getReportsRootRoute() {
    return ROUTES.SEARCH_ROOT.getRoute({
        query: getReportsRootQuery(),
        searchKey: CONST.SEARCH.SEARCH_KEYS.REPORTS,
    });
}

/** Puts Reports behind the open panel, once. Returns whether it was still missing. */
function showPendingReportsPage(): boolean {
    if (!isReportsPagePending) {
        return false;
    }
    isReportsPagePending = false;
    Navigation.replaceFullscreenUnderRHP(getReportsRootRoute());
    return true;
}

/**
 * Opens a panel over Reports, so that going back from it returns to Reports.
 *
 * Drawing Reports takes much longer than drawing the panel. When Reports is not open yet, the panel opens first, over the current page,
 * and Reports replaces that page when the panel has finished its transition, or when the panel is closed before that.
 */
function navigateOverReports(route: Route, reportsOptions?: LinkToOptions, panelOptions?: LinkToOptions) {
    // On a narrow layout the panel covers the page behind it and swiping back shows that page, so Reports has to be there from the start.
    if (isSearchTopmostFullScreenRoute() || Navigation.isTopmostRouteModalScreen() || !!reportsOptions?.forceReplace || getIsNarrowLayout()) {
        isReportsPagePending = false;
        Navigation.navigate(getReportsRootRoute(), reportsOptions);
        Navigation.setNavigationActionToMicrotaskQueue(() => {
            Navigation.navigate(route, panelOptions);
        });
        return;
    }

    Navigation.setNavigationActionToMicrotaskQueue(() => {
        isReportsPagePending = true;
        Navigation.navigate(route, {...panelOptions, skipMatchingFullScreenRoute: true});
        TransitionTracker.runAfterTransitions({callback: showPendingReportsPage, waitForUpcomingTransition: 'navigation'});
    });
}

/**
 * Runs when the right modal navigator is about to be removed. If Reports is not behind the panel yet, it is put there now, and React
 * Navigation then runs the same action again on the new state. A reset from the browser's back button carries the old page in its own
 * state, so it is cancelled and the panel is closed onto Reports instead. A reset to any other place, such as sign-out, is left alone.
 */
function showPendingReportsPageBeforeRemove(event: EventArg<'beforeRemove', true, {action: NavigationAction}>) {
    if (!showPendingReportsPage()) {
        return;
    }

    const {type, payload} = event.data.action;
    if (type !== CONST.NAVIGATION.ACTION_TYPE.RESET || !isStateOnTabNavigator(payload)) {
        return;
    }
    event.preventDefault();
    Navigation.dismissModal();
}

function isStateOnTabNavigator(state: unknown): boolean {
    if (!isRecord(state) || !Array.isArray(state.routes)) {
        return false;
    }
    const lastRoute: unknown = state.routes.at(-1);
    return isRecord(lastRoute) && lastRoute.name === NAVIGATORS.TAB_NAVIGATOR;
}

function navigateToCreateReportWorkspaceSelection(options?: LinkToOptions) {
    navigateOverReports(createDynamicRoute(DYNAMIC_ROUTES.NEW_REPORT_WORKSPACE_SELECTION.path, getReportsRootRoute()), options);
}

/**
 * Opens a report that was just created over Reports. Used by every "Create report" button.
 */
function navigateToCreatedReport(reportID: string, options?: LinkToOptions) {
    navigateOverReports(ROUTES.SEARCH_MONEY_REQUEST_REPORT.getRoute({reportID, backTo: getReportsRootRoute()}), options, options);
}

/**
 * Whether the Search page in focus is the Search root. Other pages of the Search navigator, like the Saved empty state, sit above a
 * Search root that may still hold an earlier query, which getSearchRootParamsFromRootState would return.
 */
function isSearchRootFocused(): boolean {
    const searchNavigatorState = getTopmostFullScreenRoute()?.state;
    const focusedRoute = searchNavigatorState?.routes.at(searchNavigatorState.index ?? -1);
    return focusedRoute?.name === SCREENS.SEARCH.ROOT;
}

/**
 * Returns the open Search page route when it is Reports or My reports, whose snapshot createNewReport adds the new report to.
 * A Search state kept from an earlier visit is skipped, so a report created outside Search always opens over Reports.
 * Other reports searches (e.g. Approve) may not list the new report, so they are skipped too.
 */
function getOpenReportsSearchRoute(accountID: number): Route | undefined {
    if (!isSearchTopmostFullScreenRoute() || !isSearchRootFocused()) {
        return undefined;
    }

    const searchParams = getSearchRootParamsFromRootState(navigationRef.getRootState(), false);
    const queryJSON = searchParams ? buildSearchQueryJSON(searchParams.q, searchParams.rawQuery) : undefined;
    if (!searchParams || !queryJSON || !(isDefaultExpenseReportsQuery(queryJSON) || isDefaultOwnQuery(queryJSON, CONST.SEARCH.DATA_TYPES.EXPENSE_REPORT, accountID))) {
        return undefined;
    }

    return ROUTES.SEARCH_ROOT.getRoute({query: searchParams.q, rawQuery: searchParams.rawQuery, name: searchParams.name, searchKey: searchParams.searchKey});
}

type CreatedReportDestination = {
    /** The open Search page when it is Reports or My reports, which createNewReport already adds the new report to. */
    openReportsSearchRoute: Route | undefined;

    /** Hashes of other searches that should also get the new report, passed to createNewReport. */
    additionalSnapshotHashes: number[];
};

/**
 * Computed before the report is created so createNewReport and navigateToCreatedReportInReports agree on the search behind the report.
 * When the open Search page isn't Reports or My reports, the report opens over Reports, so its cached results get the report too.
 */
function getCreatedReportDestination(accountID: number): CreatedReportDestination {
    const openReportsSearchRoute = getOpenReportsSearchRoute(accountID);
    if (openReportsSearchRoute) {
        return {openReportsSearchRoute, additionalSnapshotHashes: []};
    }

    const reportsRootQueryHash = buildSearchQueryJSON(getReportsRootQuery())?.hash;
    return {openReportsSearchRoute, additionalSnapshotHashes: reportsRootQueryHash === undefined ? [] : [reportsRootQueryHash]};
}

/**
 * Opens a newly created report over a reports search so back navigation returns there instead of Inbox.
 */
function navigateToCreatedReportInReports(reportID: string, {openReportsSearchRoute}: CreatedReportDestination, options?: LinkToOptions) {
    // Switching to another reports search would show its cached results without the new report.
    if (openReportsSearchRoute) {
        Navigation.navigate(ROUTES.SEARCH_MONEY_REQUEST_REPORT.getRoute({reportID, backTo: openReportsSearchRoute}), options);
        return;
    }

    navigateOverReports(ROUTES.SEARCH_MONEY_REQUEST_REPORT.getRoute({reportID, backTo: getReportsRootRoute()}), options);
}

export {
    getCreatedReportDestination,
    getReportsRootRoute,
    navigateToCreatedReport,
    navigateToCreatedReportInReports,
    navigateToCreateReportWorkspaceSelection,
    showPendingReportsPageBeforeRemove,
};
