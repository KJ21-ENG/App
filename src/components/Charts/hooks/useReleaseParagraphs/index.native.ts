import type UseReleaseParagraphs from './types';

/** On native, the recorded drawing reads its paragraphs again on every draw and the garbage collector reclaims them afterwards. */
const useReleaseParagraphs: UseReleaseParagraphs = () => {};

export default useReleaseParagraphs;
