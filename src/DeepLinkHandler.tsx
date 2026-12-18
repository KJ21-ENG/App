import type {EventSubscription} from 'react-native';
import type {OnyxCollection} from 'react-native-onyx';

import {useEffect, useRef, useState} from 'react';
import {Linking} from 'react-native';
import Onyx from 'react-native-onyx';

import type {Report as ReportType, ReportNameValuePairs} from './types/onyx';

import CONST from './CONST';
import useIsAuthenticated from './hooks/useIsAuthenticated';
import useOnyx from './hooks/useOnyx';
import {usePersonalDetailsByIDs} from './hooks/usePersonalDetails';
import {openReportFromDeepLink} from './libs/actions/Link';
import * as Report from './libs/actions/Report';
import {hasAuthToken, isAnonymousUser} from './libs/actions/Session';
import getNonEmptyStringOnyxID from './libs/getNonEmptyStringOnyxID';
import Log from './libs/Log';
import {getReportIDFromLink} from './libs/ReportUtils';
import {getSharedInitialURL} from './libs/startupPreload';
import {endSpan} from './libs/telemetry/activeSpans';
import {hasSecureLinkKey} from './libs/Url';
import ONYXKEYS from './ONYXKEYS';
import {guidedSetupAndTourStatusWithStoredFlagSelector} from './selectors/Onboarding';
import {isEmptyObject} from './types/utils/EmptyObject';

type DeepLinkHandlerProps = {
    /** Callback to set the initial URL resolved from deep linking */
    onInitialUrl: (url: string | null) => void;
};

function readReportCollectionsForDeepLink(): Promise<{
    allReports: OnyxCollection<ReportType>;
    reportNameValuePairs: OnyxCollection<ReportNameValuePairs>;
}> {
    const readReports = new Promise<OnyxCollection<ReportType>>((resolve) => {
        const connection = Onyx.connectWithoutView({
            key: ONYXKEYS.COLLECTION.REPORT,
            waitForCollectionCallback: true,
            callback: (val) => {
                connection.unsubscribe();
                resolve(val);
            },
        });
    });
    const readNVP = new Promise<OnyxCollection<ReportNameValuePairs>>((resolve) => {
        const connection = Onyx.connectWithoutView({
            key: ONYXKEYS.COLLECTION.REPORT_NAME_VALUE_PAIRS,
            waitForCollectionCallback: true,
            callback: (val) => {
                connection.unsubscribe();
                resolve(val);
            },
        });
    });
    return Promise.all([readReports, readNVP]).then(([allReports, reportNameValuePairs]) => ({
        allReports,
        reportNameValuePairs,
    }));
}

/**
 * Component that handles cold and warm deep links without eagerly subscribing to
 * COLLECTION.REPORT or COLLECTION.REPORT_NAME_VALUE_PAIRS on normal (url === null) cold starts.
 */
function DeepLinkHandler({onInitialUrl}: DeepLinkHandlerProps) {
    const linkingChangeListener = useRef<EventSubscription | null>(null);
    const initialUrlProcessed = useRef(false);
    const [pendingPublicRoomReportID, setPendingPublicRoomReportID] = useState('');
    const hasRefetchedPublicRoom = useRef(false);

    const [pendingPublicRoomReport] = useOnyx(`${ONYXKEYS.COLLECTION.REPORT}${getNonEmptyStringOnyxID(pendingPublicRoomReportID)}`);
    const [isLoadingApp = true] = useOnyx(ONYXKEYS.IS_LOADING_APP);
    const [session] = useOnyx(ONYXKEYS.SESSION);
    const [conciergeReportID] = useOnyx(ONYXKEYS.CONCIERGE_REPORT_ID);
    const [conciergeChat] = useOnyx(`${ONYXKEYS.COLLECTION.REPORT}${conciergeReportID}`);
    const [introSelected] = useOnyx(ONYXKEYS.NVP_INTRO_SELECTED);
    const [guidedSetupAndTourStatus] = useOnyx(ONYXKEYS.NVP_ONBOARDING, {selector: guidedSetupAndTourStatusWithStoredFlagSelector});
    const [conciergePersonalDetails] = usePersonalDetailsByIDs([CONST.ACCOUNT_ID.CONCIERGE]);
    const conciergePersonalDetailsRef = useRef(conciergePersonalDetails);
    const isAuthenticated = useIsAuthenticated();

    useEffect(() => {
        conciergePersonalDetailsRef.current = conciergePersonalDetails;
    }, [conciergePersonalDetails]);

    const trackPendingPublicRoomFromDeepLink = (url: string, isCurrentlyAuthenticated: boolean) => {
        const deepLinkReportID = getReportIDFromLink(url);
        if (!deepLinkReportID || isCurrentlyAuthenticated) {
            return;
        }
        setPendingPublicRoomReportID(deepLinkReportID);
        hasRefetchedPublicRoom.current = false;
    };

    useEffect(() => {
        let cancelled = false;
        let timeoutId: ReturnType<typeof setTimeout>;

        if (!initialUrlProcessed.current) {
            Promise.race([
                getSharedInitialURL(),
                new Promise<null>((resolve) => {
                    timeoutId = setTimeout(() => resolve(null), CONST.TIMING.GET_INITIAL_URL_TIMEOUT);
                }),
            ])
                .then((url) => {
                    if (cancelled) {
                        return;
                    }

                    const isCurrentlyAuthenticated = hasAuthToken();
                    if (!isCurrentlyAuthenticated && initialUrlProcessed.current) {
                        return;
                    }

                    initialUrlProcessed.current = true;
                    onInitialUrl(url ?? null);

                    if (url) {
                        if (conciergeReportID === undefined) {
                            Log.info('[Deep link] conciergeReportID is undefined when processing initial URL', false, {url});
                        }
                        if (introSelected === undefined) {
                            Log.info('[Deep link] introSelected is undefined when processing initial URL', false, {url});
                        }
                        if (isEmptyObject(conciergePersonalDetailsRef.current)) {
                            Log.info('[Deep link] Concierge personal details are empty when processing initial URL', false, {url});
                        }
                        readReportCollectionsForDeepLink().then(({allReports, reportNameValuePairs}) => {
                            if (cancelled) {
                                return;
                            }
                            openReportFromDeepLink(
                                url,
                                allReports,
                                isCurrentlyAuthenticated,
                                conciergeReportID,
                                introSelected,
                                guidedSetupAndTourStatus?.isSelfTourViewed,
                                guidedSetupAndTourStatus?.storedHasCompletedGuidedSetupFlow,
                                session?.accountID ?? CONST.DEFAULT_NUMBER_ID,
                                reportNameValuePairs,
                                conciergePersonalDetailsRef.current,
                            );
                            trackPendingPublicRoomFromDeepLink(url, isCurrentlyAuthenticated);
                        });
                    } else {
                        Report.doneCheckingPublicRoom();
                    }

                    endSpan(CONST.TELEMETRY.SPAN_BOOTSPLASH.DEEP_LINK);
                })
                .catch(() => {
                    if (cancelled) {
                        return;
                    }

                    initialUrlProcessed.current = true;
                    onInitialUrl(null);
                    Report.doneCheckingPublicRoom();
                    endSpan(CONST.TELEMETRY.SPAN_BOOTSPLASH.DEEP_LINK);
                });
        }

        linkingChangeListener.current = Linking.addEventListener('url', (state) => {
            if (conciergeReportID === undefined) {
                Log.info('[Deep link] conciergeReportID is undefined when processing URL change', false, {url: state.url});
            }
            if (introSelected === undefined) {
                Log.info('[Deep link] introSelected is undefined when processing URL change', false, {url: state.url});
            }
            if (isEmptyObject(conciergePersonalDetailsRef.current)) {
                Log.info('[Deep link] Concierge personal details are empty when processing URL change', false, {url: state.url});
            }
            const isCurrentlyAuthenticated = hasAuthToken();
            if (hasSecureLinkKey(state.url)) {
                onInitialUrl(state.url);
            }
            readReportCollectionsForDeepLink().then(({allReports, reportNameValuePairs}) => {
                openReportFromDeepLink(
                    state.url,
                    allReports,
                    isCurrentlyAuthenticated,
                    conciergeReportID,
                    introSelected,
                    guidedSetupAndTourStatus?.isSelfTourViewed,
                    guidedSetupAndTourStatus?.storedHasCompletedGuidedSetupFlow,
                    session?.accountID ?? CONST.DEFAULT_NUMBER_ID,
                    reportNameValuePairs,
                    conciergePersonalDetailsRef.current,
                );
                trackPendingPublicRoomFromDeepLink(state.url, isCurrentlyAuthenticated);
            });
        });

        return () => {
            cancelled = true;
            clearTimeout(timeoutId);
            linkingChangeListener.current?.remove();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally excluding isAuthenticated and onInitialUrl to avoid re-triggering deep link handling
    }, [conciergeReportID, introSelected]);

    useEffect(() => {
        if (!isAuthenticated || !initialUrlProcessed.current) {
            return;
        }

        Report.doneCheckingPublicRoom();
    }, [isAuthenticated]);

    const isAnonymous = isAnonymousUser(session);

    useEffect(() => {
        if (!pendingPublicRoomReportID || isLoadingApp || !isAnonymous) {
            return;
        }
        if (pendingPublicRoomReport?.reportID) {
            setPendingPublicRoomReportID('');
            hasRefetchedPublicRoom.current = false;
            return;
        }
        if (hasRefetchedPublicRoom.current) {
            return;
        }
        hasRefetchedPublicRoom.current = true;
        Report.openReport({
            reportID: pendingPublicRoomReportID,
            introSelected,
            conciergeChat,
            personalDetails: undefined,
            hasReportActions: false,
            currentUserAccountID: session?.accountID ?? CONST.DEFAULT_NUMBER_ID,
            isSelfTourViewed: guidedSetupAndTourStatus?.isSelfTourViewed,
            hasCompletedGuidedSetupFlow: guidedSetupAndTourStatus?.storedHasCompletedGuidedSetupFlow,
        });
    }, [
        isLoadingApp,
        isAnonymous,
        pendingPublicRoomReportID,
        pendingPublicRoomReport?.reportID,
        introSelected,
        conciergeChat,
        session?.accountID,
        guidedSetupAndTourStatus?.isSelfTourViewed,
        guidedSetupAndTourStatus?.storedHasCompletedGuidedSetupFlow,
    ]);

    return null;
}

export default DeepLinkHandler;
