import type {ThemePreferenceWithoutSystem} from '@styles/theme/types';

import CONST from '@src/CONST';

import type IllustrationsType from './types';

import darkIllustrations from './themes/dark';
import lightIllustrations from './themes/light';

const illustrations = {
    get [CONST.THEME.LIGHT]() {
        return lightIllustrations;
    },
    get [CONST.THEME.DARK]() {
        return darkIllustrations;
    },
    get [CONST.THEME.LIGHT_CONTRAST]() {
        return lightIllustrations;
    },
    get [CONST.THEME.DARK_CONTRAST]() {
        return darkIllustrations;
    },
} satisfies Record<ThemePreferenceWithoutSystem, IllustrationsType>;

const defaultIllustrations = illustrations[CONST.THEME.FALLBACK];

export default illustrations;
export {defaultIllustrations};
