/**
 * Removes the Sentry state that the previous page left on this window.
 *
 * Right after a reload, Safari can still run code of the page that is going away, for example the handler of a request the reload cancelled.
 * Sentry then saves its state on `globalThis.__SENTRY__`, but there `globalThis` already points at the new window.
 * If Sentry started with that object, every page would keep the page before it in memory for as long as the tab stays open.
 *
 * Nothing of this page has used Sentry yet, because this is the first import of index.js. So the state found here is always from the previous page.
 */
Reflect.deleteProperty(globalThis, '__SENTRY__');
