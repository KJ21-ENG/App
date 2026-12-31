import isImageDecoderReliable from '@libs/isImageDecoderReliable/index.web';

const CHROME = (version: number) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Safari/537.36`;

describe('isImageDecoderReliable', () => {
    const originalUserAgent = navigator.userAgent;

    const setUserAgent = (userAgent: string) => Object.defineProperty(navigator, 'userAgent', {value: userAgent, configurable: true});

    afterEach(() => {
        setUserAgent(originalUserAgent);
    });

    it.each([
        ['Chrome 132', CHROME(132), false],
        ['Chrome 133', CHROME(133), true],
        ['Edge 143', `${CHROME(143)} Edg/143.0.0.0`, true],
        ['Firefox', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0', false],
        ['Safari', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15', false],
    ])('answers for %s', (_browser, userAgent, expected) => {
        // Given a browser
        setUserAgent(userAgent);

        // When the app asks whether pictures can be decoded by the browser
        // Then only Chromium versions with a working decoder say yes
        expect(isImageDecoderReliable()).toBe(expected);
    });
});
