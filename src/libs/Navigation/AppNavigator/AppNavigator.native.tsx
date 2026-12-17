import type ReactComponentModule from '@src/types/utils/ReactComponentModule';

import React from 'react';

type AppNavigatorProps = {
    /** If we have an authToken this is true */
    authenticated: boolean;
};

/**
 * Native builds bundle a single Hermes bytecode file (dynamicImportMode: 'eager'), so React.lazy
 * adds two wasted Suspense fallback commit cycles and lets NavigationContainer.onReady fire before
 * AuthScreens mounts. Requiring synchronously on demand keeps PublicScreens unloaded when signed in
 * (and vice versa) while eliminating the Suspense waterfall.
 */
function AppNavigator({authenticated}: AppNavigatorProps) {
    if (authenticated) {
        const AuthScreens = require<ReactComponentModule>('./AuthScreens').default;
        return <AuthScreens />;
    }

    const PublicScreens = require<ReactComponentModule>('./PublicScreens').default;
    return <PublicScreens />;
}

export default AppNavigator;
