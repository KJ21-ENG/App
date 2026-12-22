/**
 * Only native keeps the views of closed screens in the UI runtime, so there is nothing to release here.
 */
function releaseClosedScreenMemory() {}

export default releaseClosedScreenMemory;
