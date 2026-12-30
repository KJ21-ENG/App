// Receipts and attachments are served with `Cache-Control: no-store`, so the browser would download a PDF again every time
// it is opened. The app already keeps the protected images it has shown in its own cache until sign-out, and this keeps
// the protected PDFs there too.
import {clearAuthImagesCache} from '@hooks/useCachedImageSource';

import {getErrorMessage} from '@libs/ErrorUtils';
import Log from '@libs/Log';

import CONST from '@src/CONST';

import {useEffect, useState} from 'react';

const TOKEN_PARAMETER = 'encryptedAuthToken';

// PDF viewers accept a file whose header is anywhere in the first kilobyte
const PDF_HEADER = '%PDF-';
const PDF_HEADER_SEARCH_LENGTH = 1024;

/**
 * Returns the URL a protected PDF is stored under, or undefined for any other file, such as a local one. The token
 * changes with the session and must not be saved, so it is left out.
 */
function getStorageKey(sourceURL: string | undefined) {
    if (!sourceURL?.includes(`${TOKEN_PARAMETER}=`)) {
        return undefined;
    }
    const url = new URL(sourceURL, window.location.origin);
    url.searchParams.delete(TOKEN_PARAMETER);
    return url.toString();
}

async function findStoredPDF(key: string) {
    try {
        const cache = await caches.open(CONST.CACHE_NAME.AUTH_IMAGES);
        const response = await cache.match(key);
        return await response?.blob();
    } catch (error) {
        Log.hmmm('[StoredPDF] Could not read a stored PDF', {message: getErrorMessage(error)});
        return undefined;
    }
}

/** Saves a downloaded PDF. When that fails, it is downloaded again the next time it is opened. */
async function storePDF(key: string, pdf: Blob) {
    try {
        // An error page sent with a success status would otherwise stay in place of the PDF until sign-out
        const start = await pdf.slice(0, PDF_HEADER_SEARCH_LENGTH).text();
        if (!start.includes(PDF_HEADER)) {
            return;
        }
        const cache = await caches.open(CONST.CACHE_NAME.AUTH_IMAGES);
        // Only the file is stored, because a response also keeps the URL it came from, which holds the token
        await cache.put(key, new Response(pdf));
    } catch (error) {
        if (error instanceof DOMException && error.name === 'QuotaExceededError') {
            await clearAuthImagesCache();
        }
    }
}

/**
 * Returns the URL the PDF viewer should load: a temporary file when the app could read or download the PDF itself, or
 * `sourceURL` when it couldn't, when the file isn't a protected one or when `canStore` is false. Returns undefined while
 * the PDF is on its way.
 */
function useStoredPDFSource(sourceURL: string | undefined, canStore = true) {
    const storageKey = canStore ? getStorageKey(sourceURL) : undefined;

    // A renewed session only changes the token in the URL. The open PDF stays as it is then, so the reader keeps their page.
    const [request, setRequest] = useState({sourceURL, storageKey});
    if (request.storageKey !== storageKey) {
        setRequest({sourceURL, storageKey});
    }
    const [result, setResult] = useState<{request: typeof request; objectURL?: string}>();

    useEffect(() => {
        const {sourceURL: requestURL, storageKey: requestKey} = request;
        if (!requestURL || !requestKey) {
            return;
        }
        const abortController = new AbortController();
        const {signal} = abortController;
        let objectURL: string | undefined;

        const loadPDF = async () => {
            let pdf = await findStoredPDF(requestKey);
            const isStored = !!pdf;
            if (!pdf && !signal.aborted) {
                try {
                    const response = await fetch(requestURL, {signal});
                    pdf = response.ok ? await response.blob() : undefined;
                } catch {
                    // The viewer downloads the PDF itself below, and reports the error if that fails too
                    pdf = undefined;
                }
            }
            if (signal.aborted) {
                return;
            }
            if (pdf) {
                objectURL = URL.createObjectURL(pdf);
            }
            setResult({request, objectURL});
            if (pdf && !isStored) {
                await storePDF(requestKey, pdf);
            }
        };
        loadPDF();

        return () => {
            abortController.abort();
            if (objectURL) {
                URL.revokeObjectURL(objectURL);
            }
        };
    }, [request]);

    if (!storageKey) {
        return sourceURL;
    }
    if (result?.request !== request) {
        return undefined;
    }
    return result.objectURL ?? sourceURL;
}

export default useStoredPDFSource;
