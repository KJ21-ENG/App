import type IsImageDecoderReliable from './types';

// Older versions crash on very large pictures and don't draw JPEGs with some color profiles.
const FIRST_RELIABLE_CHROMIUM_VERSION = 133;

const isImageDecoderReliable: IsImageDecoderReliable = () => {
    const chromiumVersion = /Chrome\/(\d+)/.exec(navigator.userAgent)?.[1];
    return Number(chromiumVersion ?? 0) >= FIRST_RELIABLE_CHROMIUM_VERSION;
};

export default isImageDecoderReliable;
