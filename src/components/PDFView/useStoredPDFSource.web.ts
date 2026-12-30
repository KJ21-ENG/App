// Receipts and attachments are served with `Cache-Control: no-store`, so the browser would download a PDF again every time
// it is opened. The app already keeps the protected images it has shown in its own cache until sign-out, and this keeps
// the protected PDFs there too.
import {clearAuthImagesCache} from '@hooks/useCachedImageSource';

import {getErrorMessage} from '@libs/ErrorUtils';
import Log from '@libs/Log';

import CONST from '@src/CONST';

import {useEffect, useState} from 'react';

const TOKEN_PARAMETER = 'encryptedAuthToken';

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
 * `sourceURL` when it couldn't or the file isn't a protected one. Returns undefined while the PDF is on its way.
 */
function useStoredPDFSource(sourceURL: string | undefined) {
    const storageKey = getStorageKey(sourceURL);
    const [result, setResult] = useState<{sourceURL: string; url: string}>();

    useEffect(() => {
        if (!sourceURL || !storageKey) {
            return;
        }
        const abortController = new AbortController();
        const {signal} = abortController;
        let objectURL: string | undefined;

        const loadPDF = async () => {
            let pdf = await findStoredPDF(storageKey);
            const isStored = !!pdf;
            if (!pdf && !signal.aborted) {
                try {
                    const response = await fetch(sourceURL, {signal});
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
            setResult({sourceURL, url: objectURL ?? sourceURL});
            if (pdf && !isStored) {
                await storePDF(storageKey, pdf);
            }
        };
        loadPDF();

        return () => {
            abortController.abort();
            if (objectURL) {
                URL.revokeObjectURL(objectURL);
            }
        };
    }, [sourceURL, storageKey]);

    if (!storageKey) {
        return sourceURL;
    }
    return result?.sourceURL === sourceURL ? result?.url : undefined;
}

export default useStoredPDFSource;
