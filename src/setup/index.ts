import cleanupPreMountedDraftReports from '@libs/cleanupPreMountedDraftReports';
import finishCloudflareSignInFromURL from '@libs/CloudflareAccess/finishSignInFromURL';
import intlPolyfill from '@libs/IntlPolyfill';
import registerMiddlewares from '@libs/Middleware/register';
import {startMainQueue} from '@libs/Network';
import {setMiddlewareRegistrar} from '@libs/Request';
import ReceiptStorage from '@libs/ReceiptStorage';
import registerReportActionsPagination from '@libs/registerReportActionsPagination';
import {schedulePostSplashWork, startStartupPreload} from '@libs/startupPreload';

import {setDeviceID} from '@userActions/Device';
import {restoreHomeTodoReview} from '@userActions/HomeTodoReview';
import initOnyxDerivedValues from '@userActions/OnyxDerived';
import {deferReportAttributesCompute} from '@userActions/ReportAttributesCompute';
import {resetActiveTransactionIDsAfterReload} from '@userActions/TransactionThreadNavigation';

import ONYXKEYS from '@src/ONYXKEYS';

import toSortedPolyfill from 'array.prototype.tosorted';
import {AppState, I18nManager, Platform} from 'react-native';
import Config from 'react-native-config';
import Onyx from 'react-native-onyx';

import addUtilsToWindow from './addUtilsToWindow';
import platformSetup from './platformSetup';
import telemetry from './telemetry';

const enableDevTools = Config?.USE_REDUX_DEVTOOLS === 'true';

// Inline the tiny boot defaults instead of eagerly evaluating the 11,805-line CONST monolith before Onyx.init().
const DEFAULT_ACCOUNT_DATA = {
    errors: null,
    success: '',
    isLoading: false,
};
const SKIPPABLE_COLLECTION_MEMBER_IDS = ['0', '-1', 'undefined', 'null', 'NaN'];

export default function () {
    toSortedPolyfill.shim();

    /*
     * Initialize the Onyx store FIRST when the app loads so native SQLite I/O overlaps with
     * telemetry, middleware registration, and React tree setup.
     *
     * Note: This Onyx initialization has been very intentionally placed completely outside of the React lifecycle of the main App component.
     *
     * To understand why we must do this, you must first understand that a typical React Native Android application consists of an Application and an Activity.
     * The project root's index.js runs in the Application, but the main RN `App` component + UI runs in a separate Activity, spawned when you call AppRegistry.registerComponent.
     * When an application launches in a headless JS context (i.e: when woken from a killed state by a push notification), only the Application is available, but not the UI Activity.
     * This means that in a headless context NO REACT CODE IS EXECUTED, and none of your components will mount.
     *
     * However, we still need to use Onyx to update the underlying app data from the headless JS context.
     * Therefore it must be initialized completely outside the React component lifecycle.
     */
    Onyx.init({
        keys: ONYXKEYS,
        enableDevTools,
        evictableKeys: [
            ONYXKEYS.COLLECTION.REPORT_ACTIONS,
            ONYXKEYS.COLLECTION.SNAPSHOT,
            ONYXKEYS.COLLECTION.REPORT_ACTIONS_DRAFTS,
            ONYXKEYS.COLLECTION.REPORT_ACTIONS_PAGES,
            ONYXKEYS.COLLECTION.REPORT_ACTIONS_REACTIONS,
        ],
        initialKeyStates: {
            // Clear any loading and error messages so they do not appear on app startup
            [ONYXKEYS.SESSION]: {loading: false},
            [ONYXKEYS.ACCOUNT]: DEFAULT_ACCOUNT_DATA,
            [ONYXKEYS.RAM_ONLY_IS_SIDEBAR_LOADED]: false,
            [ONYXKEYS.MODAL]: {
                isVisible: false,
                willAlertModalBecomeVisible: false,
            },
            [ONYXKEYS.RAM_ONLY_IS_PRODUCT_MARKETING_WINDOW_COVERED]: false,
            // Ensure the Supportal permission modal doesn't persist across reloads
            [ONYXKEYS.SUPPORTAL_PERMISSION_DENIED]: null,
            [ONYXKEYS.BLOCKED_ROLE_CHANGE]: null,
            [ONYXKEYS.IS_OPEN_APP_FAILURE_MODAL_OPEN]: false,
            // Without a default this server-owned NVP has no row until it arrives, and its loading status holds the Search router behind a skeleton
            [ONYXKEYS.RECENT_SEARCHES]: {},
        },
        skippableCollectionMemberIDs: SKIPPABLE_COLLECTION_MEMBER_IDS,
        snapshotMergeKeys: ['pendingAction', 'pendingFields', 'receipt'],
        ramOnlyKeys: [
            ONYXKEYS.RAM_ONLY_EXPENSE_ADDED_GROWL_TRANSACTION_IDS,
            ONYXKEYS.RAM_ONLY_ARE_TRANSLATIONS_LOADING,
            ONYXKEYS.RAM_ONLY_MOBILE_SELECTION_MODE,
            ONYXKEYS.RAM_ONLY_IS_SIDEBAR_LOADED,
            ONYXKEYS.RAM_ONLY_PENDING_TRANSACTION_DELETE_URL,
            ONYXKEYS.RAM_ONLY_IS_PRODUCT_MARKETING_WINDOW_COVERED,
            ONYXKEYS.RAM_ONLY_IS_REPORT_ATTRIBUTES_COMPUTE_DEFERRED,
            ONYXKEYS.RAM_ONLY_TRIAL_REMINDER_FIRST_SESSION_ACCOUNT_IDS,
            ONYXKEYS.DERIVED.RAM_ONLY_SORTED_REPORT_ACTIONS,
            ONYXKEYS.DERIVED.RAM_ONLY_APPROVAL_RULES_BY_POLICY_ID,
            ONYXKEYS.RAM_ONLY_IS_CHECKING_PUBLIC_ROOM,
            ONYXKEYS.RAM_ONLY_IS_CHECKING_PENDING_WALLET_APPROVAL,
            ONYXKEYS.RAM_ONLY_UPDATE_REQUIRED,
            ONYXKEYS.RAM_ONLY_IS_SEARCHING_FOR_REPORTS,
            ONYXKEYS.RAM_ONLY_SEARCH_RESULT_REPORT_IDS,
            ONYXKEYS.RAM_ONLY_HOME_TODO_REVIEW,
            ONYXKEYS.RAM_ONLY_SEARCH_TRANSACTION_WRITES,
            ONYXKEYS.RAM_ONLY_IS_SEARCHING_FOR_USERS,
            ONYXKEYS.RAM_ONLY_IS_AUTHENTICATING_WITH_SHORT_LIVED_TOKEN,
            ONYXKEYS.RAM_ONLY_WALLET_ONFIDO,
            ONYXKEYS.RAM_ONLY_HAS_FRESH_WALLET_DATA,
            ONYXKEYS.RAM_ONLY_HAS_FRESH_SEARCH_PAGE_DATA,
            ONYXKEYS.RAM_ONLY_HAS_FRESH_APP_DATA,
            ONYXKEYS.RAM_ONLY_IS_LOADING_SEARCH_FILTERS_CARD_DATA,
            ONYXKEYS.RAM_ONLY_IS_LOADING_SEARCH_FILTERS_CATEGORY_DATA,
            ONYXKEYS.COLLECTION.RAM_ONLY_SEARCH_TAG_FILTERS_PAGINATION,
            ONYXKEYS.COLLECTION.RAM_ONLY_SEARCH_TAG_FILTERS_RESULTS,
            ONYXKEYS.COLLECTION.RAM_ONLY_SEARCH_USER_FILTERS_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_SEARCH_ROW_FOCUS,
            ONYXKEYS.COLLECTION.RAM_ONLY_REPORT_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_IS_LOADING_DUPLICATE_TRANSACTION_DETAILS,
            ONYXKEYS.COLLECTION.RAM_ONLY_IS_LOADING_PER_DIEM_RATES,
            ONYXKEYS.COLLECTION.RAM_ONLY_IS_LOADING_RECEIPT_PARTNERS,
            ONYXKEYS.COLLECTION.RAM_ONLY_COMPANY_CARDS_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_COMPANY_CARDS_PAGE_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_PERSONAL_DETAILS_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_COMPANY_CARD_NUMBER_SEARCH,
            ONYXKEYS.COLLECTION.RAM_ONLY_RECEIPT_TRANSLATION_STATE,
            ONYXKEYS.RAM_ONLY_MERCHANT_RULE_SUGGESTION,
            ONYXKEYS.COLLECTION.RAM_ONLY_EXPENSIFY_CARD_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_CARD_WALLET_STATUS,
            ONYXKEYS.COLLECTION.RAM_ONLY_POLICY_CATEGORIES_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_POLICY_RULES_FETCH_STATUS,
            ONYXKEYS.COLLECTION.RAM_ONLY_POLICY_TAGS_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_POLICY_VENDORS_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_POLICY_CONNECTIONS_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_POLICY_MEMBERS_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_FULL_POLICY_SNAPSHOT,
            ONYXKEYS.RAM_ONLY_PLAID_LINK_TOKEN,
            ONYXKEYS.RAM_ONLY_MERGE_HR_LINK_TOKEN,
            ONYXKEYS.RAM_ONLY_WISE_BANK_ACCOUNT_FIELDS,
            ONYXKEYS.RAM_ONLY_WISE_KYC_REVIEW_EMBEDDED_LINK,
            ONYXKEYS.RAM_ONLY_WISE_PAYMENT_INSTRUMENT_EMBEDDED_LINK,
            ONYXKEYS.COLLECTION.RAM_ONLY_ISSUE_NEW_EXPENSIFY_CARD,
            ONYXKEYS.RAM_ONLY_DOMAIN_MEMBERS_SELECTED_FOR_MOVE,
            ONYXKEYS.RAM_ONLY_WORKSPACE_MEMBERS_SELECTED_FOR_BULK_EDIT,
            ONYXKEYS.RAM_ONLY_WORKSPACE_MEMBERS_SELECTED_FOR_ROLE_CHANGE,
            ONYXKEYS.RAM_ONLY_WORKSPACE_CATEGORIES_SELECTED_FOR_BULK_EDIT,
            ONYXKEYS.RAM_ONLY_HAS_DISMISSED_CONCIERGE_NOTIFICATION_BANNER,
            ONYXKEYS.RAM_ONLY_ENABLE_GLOBAL_REIMBURSEMENTS_MODAL,
            ONYXKEYS.RAM_ONLY_WISE_QUOTE_REQUIRED,
            ONYXKEYS.RAM_ONLY_MEMBERS_NEED_CATEGORY_MODAL,
            ONYXKEYS.RAM_ONLY_WISE_ONBOARDING_PENDING_SAVES,
            ONYXKEYS.RAM_ONLY_WISE_INTRO_READ_BANK_ACCOUNT_ID,
            ONYXKEYS.RAM_ONLY_DYNAMIC_FORM_SENSITIVE_ANSWERS,
        ],
        // Derived values are recomputed by every tab, a write counter only means something in the tab that owns it,
        // and a loading flag or running save left behind by a closed tab would never be cleared in the others.
        // The rest describe what one tab has on screen or has searched for, or what it has selected or filled in for an action it has not saved yet.
        ramOnlyKeysExcludedFromSync: [
            ONYXKEYS.RAM_ONLY_IS_SIDEBAR_LOADED,
            ONYXKEYS.RAM_ONLY_MOBILE_SELECTION_MODE,
            ONYXKEYS.RAM_ONLY_DOMAIN_MEMBERS_SELECTED_FOR_MOVE,
            ONYXKEYS.RAM_ONLY_WORKSPACE_MEMBERS_SELECTED_FOR_BULK_EDIT,
            ONYXKEYS.RAM_ONLY_WORKSPACE_MEMBERS_SELECTED_FOR_ROLE_CHANGE,
            ONYXKEYS.RAM_ONLY_WORKSPACE_CATEGORIES_SELECTED_FOR_BULK_EDIT,
            ONYXKEYS.RAM_ONLY_WISE_ONBOARDING_PENDING_SAVES,
            ONYXKEYS.RAM_ONLY_PENDING_TRANSACTION_DELETE_URL,
            ONYXKEYS.COLLECTION.RAM_ONLY_ISSUE_NEW_EXPENSIFY_CARD,
            ONYXKEYS.RAM_ONLY_IS_PRODUCT_MARKETING_WINDOW_COVERED,
            ONYXKEYS.RAM_ONLY_HOME_TODO_REVIEW,
            ONYXKEYS.RAM_ONLY_EXPENSE_ADDED_GROWL_TRANSACTION_IDS,
            ONYXKEYS.RAM_ONLY_ENABLE_GLOBAL_REIMBURSEMENTS_MODAL,
            ONYXKEYS.RAM_ONLY_MEMBERS_NEED_CATEGORY_MODAL,
            ONYXKEYS.RAM_ONLY_SEARCH_RESULT_REPORT_IDS,
            ONYXKEYS.COLLECTION.RAM_ONLY_SEARCH_TAG_FILTERS_RESULTS,
            ONYXKEYS.COLLECTION.RAM_ONLY_SEARCH_TAG_FILTERS_PAGINATION,
            ONYXKEYS.COLLECTION.RAM_ONLY_SEARCH_USER_FILTERS_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_SEARCH_ROW_FOCUS,
            ONYXKEYS.DERIVED.RAM_ONLY_SORTED_REPORT_ACTIONS,
            ONYXKEYS.DERIVED.RAM_ONLY_APPROVAL_RULES_BY_POLICY_ID,
            ONYXKEYS.RAM_ONLY_SEARCH_TRANSACTION_WRITES,
            ONYXKEYS.RAM_ONLY_ARE_TRANSLATIONS_LOADING,
            ONYXKEYS.RAM_ONLY_IS_CHECKING_PUBLIC_ROOM,
            ONYXKEYS.RAM_ONLY_IS_CHECKING_PENDING_WALLET_APPROVAL,
            ONYXKEYS.RAM_ONLY_IS_SEARCHING_FOR_REPORTS,
            ONYXKEYS.RAM_ONLY_IS_SEARCHING_FOR_USERS,
            ONYXKEYS.RAM_ONLY_IS_AUTHENTICATING_WITH_SHORT_LIVED_TOKEN,
            ONYXKEYS.RAM_ONLY_IS_LOADING_SEARCH_FILTERS_CARD_DATA,
            ONYXKEYS.RAM_ONLY_IS_LOADING_SEARCH_FILTERS_CATEGORY_DATA,
            ONYXKEYS.COLLECTION.RAM_ONLY_REPORT_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_IS_LOADING_DUPLICATE_TRANSACTION_DETAILS,
            ONYXKEYS.COLLECTION.RAM_ONLY_IS_LOADING_PER_DIEM_RATES,
            ONYXKEYS.COLLECTION.RAM_ONLY_IS_LOADING_RECEIPT_PARTNERS,
            ONYXKEYS.COLLECTION.RAM_ONLY_COMPANY_CARDS_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_COMPANY_CARDS_PAGE_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_PERSONAL_DETAILS_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_EXPENSIFY_CARD_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_POLICY_CATEGORIES_LOADING_STATE,
            ONYXKEYS.COLLECTION.RAM_ONLY_POLICY_RULES_FETCH_STATUS,
            ONYXKEYS.COLLECTION.RAM_ONLY_POLICY_TAGS_LOADING_STATE,
        ],
    });

    deferReportAttributesCompute();

    // Kick off Linking.getInitialURL(), version-gated migrateOnyx(), and IntlStore.load() immediately
    // after Onyx.init() so native I/O overlaps with telemetry, middlewares, and React mount.
    startStartupPreload();

    // Register API middlewares lazily on the first network request so 25 middleware modules +
    // API/types.ts (2,229 lines) do not block JS startup before any request is sent.
    setMiddlewareRegistrar(registerMiddlewares);

    telemetry();

    // Polyfill the Intl API if locale data is not as expected
    intlPolyfill();

    // Must run after Onyx.init(): a completed exchange persists the session
    finishCloudflareSignInFromURL();

    if (Platform.OS !== 'android' || AppState.currentState === 'background') {
        resetActiveTransactionIDsAfterReload();
        restoreHomeTodoReview();
        import('@libs/Notification/PushNotification/subscribeToPushNotifications');
        import('@libs/telemetry/TelemetrySynchronizer');
        startMainQueue();
    } else {
        // On Android foreground cold start, defer non-critical queue timers, Airship JS registration,
        // and telemetry synchronization until after first draw so Hermes stays clear for Home.
        schedulePostSplashWork(() => {
            resetActiveTransactionIDsAfterReload();
            restoreHomeTodoReview();
            startMainQueue();
        }, 150);
        schedulePostSplashWork(() => {
            import('@libs/Notification/PushNotification/subscribeToPushNotifications');
            import('@libs/telemetry/TelemetrySynchronizer');
        }, 450);
    }

    // Defer non-first-screen full-collection subscriptions and background housekeeping until after
    // the boot splash hides so SQLite and Hermes stay clear for the first screen render.
    // Persisted derived values remain readable from disk immediately; pagination also initializes
    // lazily on the first paginated request if one arrives earlier.
    schedulePostSplashWork(() => {
        initOnyxDerivedValues();
        registerReportActionsPagination();
    }, 350);
    schedulePostSplashWork(() => {
        cleanupPreMountedDraftReports();
        ReceiptStorage.sweepLeftovers();
        setDeviceID();
    }, 700);

    // AndroidManifest already sets android:supportsRtl="false"; skip redundant native I18nManager calls on Android.
    if (Platform.OS !== 'android') {
        I18nManager.allowRTL(false);
        I18nManager.forceRTL(false);
    }

    // Perform any other platform-specific setup
    platformSetup();

    addUtilsToWindow();
}
