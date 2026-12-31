/** Defer mounting report actions until the initial Inbox tab transition settles. */
import NavigationDeferredMount from '@components/NavigationDeferredMount';

import {isArm} from '@libs/f1Arm';
import Log from '@libs/Log';

import CONST from '@src/CONST';

import {useNavigation} from '@react-navigation/native';
import React, {useEffect, useState} from 'react';

import ReportActionsLoadingSkeleton from './report/ReportActionsLoadingSkeleton';
import ReportActions from './ReportActions';

type ReportActionsWithInboxTabDeferredMountProps = {
    /** The report ID used by the deferred loading skeleton */
    reportID: string | undefined;

    /** Whether to defer mounting report actions during the initial Inbox tab navigation */
    shouldDefer: boolean;
};

function ReportActionsWithInboxTabDeferredMount({reportID, shouldDefer}: ReportActionsWithInboxTabDeferredMountProps) {
    const navigation = useNavigation();
    // A chat that mounts under an open RHP must not hold up the taps on that RHP, so its messages mount as a transition.
    const [isMountedCovered] = useState(() => isArm('defer', 'all') && !navigation.isFocused());
    useEffect(() => {
        Log.info(`[F1] chat mounted, covered ${!navigation.isFocused()}, deferred ${isMountedCovered}`);
        return () => Log.info('[F1] chat unmounted');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    if (!shouldDefer && !isMountedCovered) {
        return <ReportActions />;
    }

    return (
        <NavigationDeferredMount
            waitForUpcomingTransition={false}
            placeholder={
                // Deferral, not a data wait. Closing the span here would time the defer and tag a cached report cold.
                <ReportActionsLoadingSkeleton
                    reportID={reportID}
                    skeletonName={CONST.TELEMETRY.CANCELED_BY_SKELETON.INBOX_TAB_DEFER}
                    shouldMarkOpenReportEnd={false}
                />
            }
        >
            <ReportActions />
        </NavigationDeferredMount>
    );
}

export default ReportActionsWithInboxTabDeferredMount;
