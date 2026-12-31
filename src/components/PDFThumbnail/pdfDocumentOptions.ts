// pdf.js 5 decodes photos inside PDFs in JavaScript on Chromium browsers, because of two browser bugs that Chrome 133 fixed.
// A scanned page then takes about a second longer. Firefox and Safari let the browser decode by default, and so does pdf.js 6.
const FIRST_CHROME_WITH_FIXED_IMAGE_DECODER = 133;
const chromeVersion = Number(/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0);

// Use a root-relative URL so the CMap files (needed to render non-Latin fonts) resolve against
// the server root instead of the current deep route. Shared by every react-pdf <Document> in the app.
const PDF_DOCUMENT_OPTIONS = {
    cMapUrl: '/cmaps/',
    cMapPacked: true,
    // Without the option, pdf.js picks its own default for the browser
    ...(chromeVersion >= FIRST_CHROME_WITH_FIXED_IMAGE_DECODER ? {isImageDecoderSupported: true} : {}),
};

export default PDF_DOCUMENT_OPTIONS;
