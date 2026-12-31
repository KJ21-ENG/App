import isImageDecoderReliable from '@libs/isImageDecoderReliable';

// Use a root-relative URL so the CMap files (needed to render non-Latin fonts) resolve against
// the server root instead of the current deep route. Shared by every react-pdf <Document> in the app.
const PDF_DOCUMENT_OPTIONS = {
    cMapUrl: '/cmaps/',
    cMapPacked: true,
    // pdf.js 5 decodes photos in JavaScript on Chromium browsers, which makes a scanned page wait about half a second longer.
    // Firefox and Safari let the browser decode them by default, and so does pdf.js 6.
    ...(isImageDecoderReliable() ? {isImageDecoderSupported: true} : {}),
};

export default PDF_DOCUMENT_OPTIONS;
