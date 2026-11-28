/**
 * Pins patches/react-native/react-native+0.88.0+040+skip-eager-legacy-view-manager-constants.patch.
 *
 * In the new architecture, React Native's UIManager copied the legacy interop constants of every view manager onto
 * itself when the module was first evaluated. On Android that is one synchronous native call on the JS thread that
 * builds the config of every eager view manager by reflection, before the first screen. With the patch, the constants
 * are fetched only when a caller asks for them through `getViewManagerConfig`, `getConstants` or
 * `getConstantsForViewManager`, and those calls return what they returned before.
 */
import path from 'path';

type ViewManagerConfig = {
    NativeProps: Record<string, string>;
};

type UIManagerUnderTest = {
    hasViewManagerConfig: (viewManagerName: string) => boolean;
    getViewManagerConfig: (viewManagerName: string) => unknown;
    getConstants: () => Record<string, unknown>;
};

const BRIDGELESS_UI_MANAGER_MODULE = 'react-native/Libraries/ReactNative/BridgelessUIManager';
const UI_MANAGER_MODULE = 'react-native/Libraries/ReactNative/UIManager';

// The globals React Native installs in the new architecture when the legacy view config interop layer is on.
const BRIDGELESS_GLOBAL = 'RN$Bridgeless';
const GET_CONSTANTS_GLOBAL = 'RN$LegacyInterop_UIManager_getConstants';
const GET_CONSTANTS_FOR_VIEW_MANAGER_GLOBAL = 'RN$LegacyInterop_UIManager_getConstantsForViewManager';
const GET_DEFAULT_EVENT_TYPES_GLOBAL = 'RN$LegacyInterop_UIManager_getDefaultEventTypes';
const HAS_COMPONENT_GLOBAL = '__nativeComponentRegistry__hasComponent';
const TEST_GLOBALS = [BRIDGELESS_GLOBAL, GET_CONSTANTS_GLOBAL, GET_CONSTANTS_FOR_VIEW_MANAGER_GLOBAL, GET_DEFAULT_EVENT_TYPES_GLOBAL, HAS_COMPONENT_GLOBAL];

// An eager view manager: its config is part of the constants that the native side builds in one call.
const EAGER_VIEW_MANAGER = 'RCTPdf';
const EAGER_VIEW_MANAGER_CONFIG: ViewManagerConfig = {NativeProps: {path: 'String', page: 'number'}};

// A lazy view manager: the constants only list its name, and its config is fetched on its own.
const LAZY_VIEW_MANAGER = 'RCTView';
const LAZY_VIEW_MANAGER_CONFIG: ViewManagerConfig = {NativeProps: {accessible: 'boolean'}};

const getConstants = jest.fn<Record<string, unknown>, []>();
const getConstantsForViewManager = jest.fn<ViewManagerConfig | undefined, [string]>();
const getDefaultEventTypes = jest.fn<Record<string, unknown>, []>();
const hasComponent = jest.fn<boolean, [string]>();

/** Evaluates React Native's real UIManager module in a fresh module registry, as Android's new architecture does. */
function loadUIManager(): UIManagerUnderTest {
    let uiManager: UIManagerUnderTest | undefined;
    jest.isolateModules(() => {
        // BridgelessUIManager picks its Android-only APIs with Platform.select, and Jest resolves Platform to its iOS file.
        // Mock the exact file BridgelessUIManager imports, so the Android APIs (getConstantsForViewManager) exist.
        const platformModulePath = path.join(path.dirname(require.resolve(BRIDGELESS_UI_MANAGER_MODULE)), '..', 'Utilities', 'Platform');
        jest.doMock(platformModulePath, () => ({
            __esModule: true,
            default: {
                OS: 'android',
                select: (spec: Record<string, unknown>) => ('android' in spec ? spec.android : spec.default),
            },
        }));
        uiManager = jest.requireActual<{default: UIManagerUnderTest}>(UI_MANAGER_MODULE).default;
    });

    if (!uiManager) {
        throw new Error('Failed to load UIManager');
    }
    return uiManager;
}

describe('BridgelessUIManager legacy view manager constants', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        getConstants.mockImplementation(() => ({
            [EAGER_VIEW_MANAGER]: EAGER_VIEW_MANAGER_CONFIG,
            ViewManagerNames: [LAZY_VIEW_MANAGER],
            LazyViewManagersEnabled: true,
        }));
        getConstantsForViewManager.mockImplementation((viewManagerName) => (viewManagerName === LAZY_VIEW_MANAGER ? LAZY_VIEW_MANAGER_CONFIG : undefined));
        getDefaultEventTypes.mockReturnValue({});
        hasComponent.mockImplementation((name) => name === EAGER_VIEW_MANAGER || name === LAZY_VIEW_MANAGER);

        Reflect.set(globalThis, BRIDGELESS_GLOBAL, true);
        Reflect.set(globalThis, GET_CONSTANTS_GLOBAL, getConstants);
        Reflect.set(globalThis, GET_CONSTANTS_FOR_VIEW_MANAGER_GLOBAL, getConstantsForViewManager);
        Reflect.set(globalThis, GET_DEFAULT_EVENT_TYPES_GLOBAL, getDefaultEventTypes);
        Reflect.set(globalThis, HAS_COMPONENT_GLOBAL, hasComponent);
    });

    afterEach(() => {
        for (const name of TEST_GLOBALS) {
            Reflect.deleteProperty(globalThis, name);
        }
    });

    it('does not fetch any constants when the module is evaluated', () => {
        loadUIManager();

        expect(getConstants).not.toHaveBeenCalled();
        expect(getConstantsForViewManager).not.toHaveBeenCalled();
    });

    it('does not fetch any constants for hasViewManagerConfig', () => {
        const uiManager = loadUIManager();

        expect(uiManager.hasViewManagerConfig(EAGER_VIEW_MANAGER)).toBe(true);
        expect(uiManager.hasViewManagerConfig('RCTNotRegistered')).toBe(false);

        expect(hasComponent).toHaveBeenCalledWith(EAGER_VIEW_MANAGER);
        expect(getConstants).not.toHaveBeenCalled();
        expect(getConstantsForViewManager).not.toHaveBeenCalled();
    });

    it('fetches the constants once when the config of an eager view manager is requested', () => {
        const uiManager = loadUIManager();

        expect(uiManager.getViewManagerConfig(EAGER_VIEW_MANAGER)).toBe(EAGER_VIEW_MANAGER_CONFIG);
        expect(uiManager.getViewManagerConfig(EAGER_VIEW_MANAGER)).toBe(EAGER_VIEW_MANAGER_CONFIG);

        expect(getConstants).toHaveBeenCalledTimes(1);
        expect(getConstantsForViewManager).not.toHaveBeenCalled();
    });

    it('fetches the config of a lazy view manager once, when it is requested', () => {
        const uiManager = loadUIManager();

        expect(uiManager.getViewManagerConfig(LAZY_VIEW_MANAGER)).toBe(LAZY_VIEW_MANAGER_CONFIG);
        expect(uiManager.getViewManagerConfig(LAZY_VIEW_MANAGER)).toBe(LAZY_VIEW_MANAGER_CONFIG);

        expect(getConstants).toHaveBeenCalledTimes(1);
        expect(getConstantsForViewManager).toHaveBeenCalledTimes(1);
        expect(getConstantsForViewManager).toHaveBeenCalledWith(LAZY_VIEW_MANAGER);
    });

    it('still returns the native constants from getConstants', () => {
        const uiManager = loadUIManager();

        expect(uiManager.getConstants()).toEqual({
            [EAGER_VIEW_MANAGER]: EAGER_VIEW_MANAGER_CONFIG,
            ViewManagerNames: [LAZY_VIEW_MANAGER],
            LazyViewManagersEnabled: true,
        });
        expect(getConstants).toHaveBeenCalledTimes(1);
    });
});
