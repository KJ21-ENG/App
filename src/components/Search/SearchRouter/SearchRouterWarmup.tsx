import useOnyx from '@hooks/useOnyx';

import {loadRightModalNavigator, loadSearchRouterPage} from '@libs/Navigation/AppNavigator/searchRouterLazyLoaders';
import {Scheduler} from '@libs/Scheduler';

import CONST from '@src/CONST';
import ONYXKEYS from '@src/ONYXKEYS';
import {useSplashScreenState} from '@src/SplashScreenStateContext';

import type {ComponentType} from 'react';

import {useEffect, useState} from 'react';

import type {SearchRouterOptionsWarmerProps} from './SearchRouterOptionsWarmer';

import {getIsSearchRouterOpenOrOpening} from './SearchRouterContext';

/**
 * Moves the first search-open of the session off the critical path: evaluates the SearchRouterPage and
 * RightModalNavigator module graphs, then mounts SearchRouterOptionsWarmer to build the empty-query
 * option list into `createFilteredOptionList`'s cache. Runs in the first idle window after OpenApp is
 * applied, or after the scheduler's starvation fallback if the thread never goes idle.
 */
function SearchRouterWarmup() {
    const [isLoadingApp] = useOnyx(ONYXKEYS.IS_LOADING_APP);
    const {splashScreenState} = useSplashScreenState();
    const isSplashHidden = splashScreenState === CONST.BOOT_SPLASH_STATE.HIDDEN;
    const [OptionsWarmer, setOptionsWarmer] = useState<ComponentType<SearchRouterOptionsWarmerProps> | null>(null);

    useEffect(() => {
        // Wait for both splash hide and initial app load so warming SearchRouterPage / RightModalNavigator
        // never hijacks the JS thread during the boot splash exit window.
        if (!isSplashHidden || isLoadingApp !== false) {
            return;
        }

        const task = Scheduler.scheduleWhenIdle(() => {
            // Already opening or open, so these costs are being paid live.
            if (getIsSearchRouterOpenOrOpening()) {
                return;
            }

            loadSearchRouterPage();
            loadRightModalNavigator();
            setOptionsWarmer(() => require<{default: ComponentType<SearchRouterOptionsWarmerProps>}>('@components/Search/SearchRouter/SearchRouterOptionsWarmer').default);
        });

        return () => task.cancel();
    }, [isLoadingApp, isSplashHidden]);

    if (!OptionsWarmer) {
        return null;
    }

    return <OptionsWarmer onDone={() => setOptionsWarmer(null)} />;
}

export default SearchRouterWarmup;
