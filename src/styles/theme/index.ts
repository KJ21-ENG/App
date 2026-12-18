import CONST from '@src/CONST';

import type {ThemeColors, ThemePreferenceWithoutSystem} from './types';

import darkTheme from './themes/dark';
import darkContrastTheme from './themes/dark-contrast';
import lightTheme from './themes/light';
import lightContrastTheme from './themes/light-contrast';

const themes = {
    get [CONST.THEME.LIGHT]() {
        return lightTheme;
    },
    get [CONST.THEME.DARK]() {
        return darkTheme;
    },
    get [CONST.THEME.LIGHT_CONTRAST]() {
        return lightContrastTheme;
    },
    get [CONST.THEME.DARK_CONTRAST]() {
        return darkContrastTheme;
    },
} satisfies Record<ThemePreferenceWithoutSystem, ThemeColors>;

const defaultTheme = themes[CONST.THEME.FALLBACK];

export default themes;
export {defaultTheme};
