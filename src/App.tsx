import {PortalProvider} from '@gorhom/portal';
import {wrap as sentryWrap} from '@sentry/react-native';
import {maybeCompleteAuthSession} from 'expo-web-browser';
import React, {useEffect, useState} from 'react';
import {LogBox, Platform, View} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {PickerStateProvider} from 'react-native-picker-select';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import '../wdyr';
import {ActionSheetAwareScrollViewProvider} from './components/ActionSheetAwareScrollView';
import ActiveElementRoleProvider from './components/ActiveElementRoleProvider';
import {AvatarTooltipsProvider} from './components/Avatar/tooltips/AvatarTooltipContext';
import {dismissPinnedChartTooltip} from './components/Charts/utils/pinnedChartTooltip';
import ColorSchemeWrapper from './components/ColorSchemeWrapper';
import ComposeProviders from './components/ComposeProviders';
import {CurrencyListContextProvider} from './components/CurrencyListContextProvider';
import {CurrentUserPersonalDetailsProvider} from './components/CurrentUserPersonalDetailsProvider';
import CustomStatusBarAndBackground from './components/CustomStatusBarAndBackground';
import CustomStatusBarAndBackgroundContextProvider from './components/CustomStatusBarAndBackground/CustomStatusBarAndBackgroundContextProvider';
import EditingCellProvider from './components/EditableCell/EditingCellContext';
import EnvironmentProvider from './components/EnvironmentContextProvider';
import ErrorBoundary from './components/ErrorBoundary';
import FullScreenBlockingViewContextProvider from './components/FullScreenBlockingViewContextProvider';
import FullScreenLoaderContextProvider from './components/FullScreenLoaderContext';
import HTMLEngineProvider from './components/HTMLEngineProvider';
import InitialURLContextProvider from './components/InitialURLContextProvider';
import {InputBlurContextProvider} from './components/InputBlurContext';
import KeyboardProvider from './components/KeyboardProvider';
import LandscapeKeyboardDismissAreas from './components/LandscapeKeyboardDismissAreas';
import {LocaleContextProvider} from './components/LocaleContextProvider';
import {ModalProvider} from './components/Modal/Global/ModalContext';
import NavigationBar from './components/NavigationBar';
import OnyxListItemProvider from './components/OnyxListItemProvider';
import PopoverContextProvider from './components/PopoverProvider';
import ScrollOffsetContextProvider from './components/ScrollOffsetContextProvider';
import SidePanelContextProvider from './components/SidePanel/SidePanelContextProvider';
import SVGDefinitionsProvider from './components/SVGDefinitionsProvider';
import ThemeIllustrationsProvider from './components/ThemeIllustrationsProvider';
import ThemeProvider from './components/ThemeProvider';
import ThemeStylesProvider from './components/ThemeStylesContextProvider';
import {KeyboardStateProvider} from './components/withKeyboardState';
import CONFIG from './CONFIG';
import CONST from './CONST';
import Expensify from './Expensify';
import {CurrentReportIDContextProvider} from './hooks/useCurrentReportID';
import useDefaultDragAndDrop from './hooks/useDefaultDragAndDrop';
import useRescueStuckReportTextSelection from './hooks/useRescueStuckReportTextSelection';
import HybridAppHandler from './HybridAppHandler';
import OnyxUpdateManager from './libs/actions/OnyxUpdateManager';
import migrateOnyx, {isOnyxMigrationComplete} from './libs/migrateOnyx';
import {schedulePostSplashWork} from './libs/startupPreload';
import touchEventBoundaryProps from './libs/telemetry/touchEventBoundaryProps';
import {ConciergeChatHistoryProvider} from './pages/inbox/ConciergeChatHistoryContext';
import {SplashScreenStateContextProvider} from './SplashScreenStateContext';

if (CONFIG.IS_HYBRID_APP) {
    require('./libs/HybridApp');
    require('./setup/hybridApp');
}

if (Platform.OS !== 'android') {
    require('./setup/backgroundLocationTrackingTask');
    require('./setup/backgroundTask');
} else {
    // On Android foreground cold start, defer Expo TaskManager (94 ms JSI init + 36 Parcel errors)
    // and background fetch task registration until after first screen draw.
    schedulePostSplashWork(() => {
        require('./setup/backgroundLocationTrackingTask');
        require('./setup/backgroundTask');
    }, 600);
}

// This is needed to close pop-up window during logout for users logged in via SSO (not needed on Android cold start)
if (Platform.OS !== 'android') {
    maybeCompleteAuthSession();
}

LogBox.ignoreLogs([
    // Basically it means that if the app goes in the background and back to foreground on Android,
    // the timer is lost. Currently Expensify is using a 30 minutes interval to refresh personal details.
    // More details here: https://git.io/JJYeb
    'Setting a timer for a long period of time',
]);

const fill = {flex: 1};

const StrictModeWrapper = CONFIG.USE_REACT_STRICT_MODE_IN_DEV ? React.StrictMode : ({children}: {children: React.ReactElement}) => children;

function App() {
    useDefaultDragAndDrop();
    useRescueStuckReportTextSelection();
    const [isOnyxReady, setIsOnyxReady] = useState(() => Platform.OS !== 'android' || isOnyxMigrationComplete());

    useEffect(() => {
        if (!isOnyxReady) {
            migrateOnyx().then(() => setIsOnyxReady(true));
        }
    }, [isOnyxReady]);

    useEffect(() => {
        if (Platform.OS === 'android') {
            schedulePostSplashWork(() => OnyxUpdateManager(), 100);
            return;
        }
        OnyxUpdateManager();
    }, []);

    return (
        <StrictModeWrapper>
            <SplashScreenStateContextProvider>
                <InitialURLContextProvider>
                    {CONFIG.IS_HYBRID_APP && <HybridAppHandler />}

                    <GestureHandlerRootView style={fill}>
                        {/* Initialize metrics early to ensure the UI renders even when NewDot is hidden.
                            This is necessary for iOS HybridApp's SignInPage to appear correctly without the bootsplash.
                            See: https://github.com/Expensify/App/pull/65178#issuecomment-3139026551
                        */}
                        <SafeAreaProvider
                            initialMetrics={{
                                insets: {top: 0, right: 0, bottom: 0, left: 0},
                                frame: {x: 0, y: 0, width: 0, height: 0},
                            }}
                        >
                            <View
                                style={fill}
                                fsClass={CONST.FULLSTORY.CLASS.UNMASK}
                                onTouchStart={dismissPinnedChartTooltip}
                            >
                                {isOnyxReady ? (
                                    <ComposeProviders
                                        components={[
                                            OnyxListItemProvider,
                                            CurrentUserPersonalDetailsProvider,
                                            LocaleContextProvider,
                                            CurrencyListContextProvider,
                                            ThemeProvider,
                                            ThemeStylesProvider,
                                            ThemeIllustrationsProvider,
                                            SVGDefinitionsProvider,
                                            HTMLEngineProvider,
                                            PortalProvider,
                                            PopoverContextProvider,
                                            CurrentReportIDContextProvider,
                                            ConciergeChatHistoryProvider,
                                            ScrollOffsetContextProvider,
                                            PickerStateProvider,
                                            EnvironmentProvider,
                                            CustomStatusBarAndBackgroundContextProvider,
                                            ActiveElementRoleProvider,
                                            ActionSheetAwareScrollViewProvider,
                                            KeyboardProvider,
                                            KeyboardStateProvider,
                                            InputBlurContextProvider,
                                            FullScreenBlockingViewContextProvider,
                                            FullScreenLoaderContextProvider,
                                            ModalProvider,
                                            SidePanelContextProvider,
                                            EditingCellProvider,
                                            AvatarTooltipsProvider,
                                        ]}
                                    >
                                        <CustomStatusBarAndBackground />
                                        <ErrorBoundary errorMessage="NewExpensify crash caught by error boundary">
                                            <ColorSchemeWrapper>
                                                <Expensify />
                                            </ColorSchemeWrapper>
                                        </ErrorBoundary>
                                        <NavigationBar />
                                        <LandscapeKeyboardDismissAreas />
                                    </ComposeProviders>
                                ) : null}
                            </View>
                        </SafeAreaProvider>
                    </GestureHandlerRootView>
                </InitialURLContextProvider>
            </SplashScreenStateContextProvider>
        </StrictModeWrapper>
    );
}

// On Android, skip eager top-level @sentry/react-native evaluation (saves ~220 ms on mqt_v_js);
// ErrorBoundary catches React errors and deferred setupSentry() initializes immediately post-splash.
const WrappedApp: React.ComponentType = Platform.OS === 'android' ? App : sentryWrap(App, {touchEventBoundaryProps});
WrappedApp.displayName = 'App';
export default WrappedApp;
