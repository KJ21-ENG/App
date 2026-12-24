import {getCurrentScope} from '@sentry/core';

describe('removePreviousPageSentryState', () => {
    it('makes Sentry start with a state of its own instead of the one the previous page left', () => {
        // Given Sentry state on the window before the app starts, as the previous page leaves it after a reload in Safari
        const previousPageScope = getCurrentScope();
        expect(getCurrentScope()).toBe(previousPageScope);

        // When the web app runs its first import
        jest.isolateModules(() => {
            jest.requireActual('@src/setup/removePreviousPageSentryState/index.web.ts');
        });

        // Then Sentry creates a new state and no longer reaches the previous page
        expect(getCurrentScope()).not.toBe(previousPageScope);
    });
});
