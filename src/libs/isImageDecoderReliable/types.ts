/** Whether this is a Chromium browser whose ImageDecoder draws pictures correctly. False in Firefox and Safari, where pdf.js decides by itself. */
type IsImageDecoderReliable = () => boolean;

export default IsImageDecoderReliable;
