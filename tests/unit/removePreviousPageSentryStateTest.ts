import {getCurrentScope} from '@sentry/core';
import fs from 'fs';
import path from 'path';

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

    it('is the first import of the app', () => {
        // Given the entry file of the app
        const entryFile = fs.readFileSync(path.resolve(__dirname, '../../index.js'), 'utf8');

        // When we look at its first import
        const firstImport = entryFile.split('\n').find((line) => line.startsWith('import '));

        // Then it is the clean-up, because after any import that loads Sentry it would delete the state of this page
        expect(firstImport).toBe("import './src/setup/removePreviousPageSentryState';");
    });
});
