/** Verify that a protected PDF is downloaded once and read from the app's own cache every time it is opened again. */
import {act, renderHook, waitFor} from '@testing-library/react-native';

import useStoredPDFSource from '@components/PDFView/useStoredPDFSource.web';

import CONST from '@src/CONST';

import createMock from '../utils/createMock';

const PDF_URL = 'https://www.expensify.com/receipts/w_receipt.pdf';
const SOURCE_URL = `${PDF_URL}?encryptedAuthToken=first`;
const RENEWED_SOURCE_URL = `${PDF_URL}?encryptedAuthToken=second`;
const OTHER_SOURCE_URL = 'https://www.expensify.com/receipts/w_other.pdf?encryptedAuthToken=first';
const LOCAL_URL = 'blob:local.pdf';

const originalResponse = Object.getOwnPropertyDescriptor(global, 'Response');
const originalCaches = Object.getOwnPropertyDescriptor(window, 'caches');
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

const storedFiles = new Map<string, Response>();
const putFile = jest.fn<Promise<void>, [string, Response]>();
const deleteCache = jest.fn<Promise<boolean>, [string]>();
const createObjectURL = jest.fn<string, [Blob]>();
const revokeObjectURL = jest.fn<void, [string]>();
let fetchPDF: jest.SpyInstance<ReturnType<typeof fetch>, Parameters<typeof fetch>>;

// Like the browser's, a response built from a file has no URL
class MockResponse {
    readonly url = '';

    private readonly file: Blob;

    constructor(file: Blob) {
        this.file = file;
    }

    blob() {
        return Promise.resolve(this.file);
    }
}

function createFile(start = '%PDF-1.7') {
    return createMock<Blob>({slice: () => createMock<Blob>({text: () => Promise.resolve(start)})});
}

function createDownload(file = createFile(), ok = true) {
    return createMock<Response>({ok, url: SOURCE_URL, blob: () => Promise.resolve(file)});
}

function restoreProperty(target: typeof globalThis | typeof URL, name: string, descriptor: PropertyDescriptor | undefined) {
    if (descriptor) {
        Object.defineProperty(target, name, descriptor);
        return;
    }
    Reflect.deleteProperty(target, name);
}

function openPDF(sourceURL: string | undefined, canStore?: boolean) {
    return renderHook(({url}: {url: string | undefined}) => useStoredPDFSource(url, canStore), {initialProps: {url: sourceURL}});
}

describe('useStoredPDFSource', () => {
    beforeEach(() => {
        storedFiles.clear();
        putFile.mockReset().mockImplementation((key, response) => {
            storedFiles.set(key, response);
            return Promise.resolve();
        });
        deleteCache.mockReset().mockResolvedValue(true);
        createObjectURL.mockReset().mockImplementation(() => `blob:pdf-${createObjectURL.mock.calls.length}`);
        revokeObjectURL.mockReset();
        fetchPDF = jest.spyOn(global, 'fetch').mockImplementation(() => Promise.resolve(createDownload()));

        const cache = {match: (key: string) => Promise.resolve(storedFiles.get(key)), put: putFile};
        Object.defineProperty(window, 'caches', {value: {open: () => Promise.resolve(cache), delete: deleteCache}, configurable: true, writable: true});
        Object.defineProperty(global, 'Response', {value: MockResponse, configurable: true, writable: true});
        Object.defineProperty(URL, 'createObjectURL', {value: createObjectURL, configurable: true, writable: true});
        Object.defineProperty(URL, 'revokeObjectURL', {value: revokeObjectURL, configurable: true, writable: true});
    });

    afterEach(() => {
        fetchPDF.mockRestore();
        restoreProperty(window, 'caches', originalCaches);
        restoreProperty(global, 'Response', originalResponse);
        restoreProperty(URL, 'createObjectURL', originalCreateObjectURL);
        restoreProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
    });

    it('downloads a PDF once and reads it from the cache the next time, even in a renewed session', async () => {
        // Given a PDF that was never opened
        const firstOpening = openPDF(SOURCE_URL);

        // Then the viewer waits for the download instead of starting its own
        expect(firstOpening.result.current).toBeUndefined();
        await waitFor(() => expect(firstOpening.result.current).toBe('blob:pdf-1'));

        // And the file is stored without the session's token, neither in the key nor in the stored response
        await waitFor(() => expect(putFile).toHaveBeenCalledTimes(1));
        expect([...storedFiles.keys()]).toEqual([PDF_URL]);
        expect(storedFiles.get(PDF_URL)?.url).toBe('');

        // When the PDF is closed and opened again after the token changed
        firstOpening.unmount();
        const secondOpening = openPDF(RENEWED_SOURCE_URL);

        // Then it comes from the cache without another request
        await waitFor(() => expect(secondOpening.result.current).toBe('blob:pdf-2'));
        expect(fetchPDF).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['is refused', () => Promise.resolve(createDownload(createFile(), false))],
        ['fails', () => Promise.reject(new TypeError('Failed to fetch'))],
    ])('lets the viewer download the PDF itself when the download %s', async (_, download) => {
        // Given a download that doesn't bring the PDF
        fetchPDF.mockImplementation(download);

        // When the PDF is opened
        const {result, rerender} = openPDF(SOURCE_URL);

        // Then the viewer gets the PDF's own URL, so it reports the error as it does for any other file
        await waitFor(() => expect(result.current).toBe(SOURCE_URL));
        expect(putFile).not.toHaveBeenCalled();

        // And it gets the new URL when the session is renewed, so it can try again
        rerender({url: RENEWED_SOURCE_URL});
        expect(result.current).toBe(RENEWED_SOURCE_URL);
    });

    it('still shows the PDF when the storage is full, and empties the cache', async () => {
        // Given a browser with no space left
        putFile.mockRejectedValue(new DOMException('Quota exceeded', 'QuotaExceededError'));

        // When a PDF is opened
        const {result} = openPDF(SOURCE_URL);

        // Then it is shown, and the cache is emptied as it is for images
        await waitFor(() => expect(result.current).toBe('blob:pdf-1'));
        await waitFor(() => expect(deleteCache).toHaveBeenCalledWith(CONST.CACHE_NAME.AUTH_IMAGES));
    });

    it('does not store a file that is not a PDF', async () => {
        // Given a server that answers with an error page and a success status
        const readStart = jest.fn(() => Promise.resolve('<!DOCTYPE html>'));
        fetchPDF.mockImplementation(() => Promise.resolve(createDownload(createMock<Blob>({slice: () => createMock<Blob>({text: readStart})}))));

        // When the PDF is opened
        const {result} = openPDF(SOURCE_URL);
        await waitFor(() => expect(result.current).toBe('blob:pdf-1'));
        await waitFor(() => expect(readStart).toHaveBeenCalled());
        await act(async () => {
            await Promise.resolve();
        });

        // Then the page isn't kept, so the next opening asks the server again
        expect(putFile).not.toHaveBeenCalled();
    });

    it('stops the download when the PDF is closed before it arrives', async () => {
        // Given a download that is still running
        let finishDownload: (response: Response) => void = () => {};
        fetchPDF.mockImplementation(
            () =>
                new Promise<Response>((resolve) => {
                    finishDownload = resolve;
                }),
        );
        const {unmount} = openPDF(SOURCE_URL);
        await waitFor(() => expect(fetchPDF).toHaveBeenCalledTimes(1));

        // When the PDF is closed, and the file arrives anyway
        unmount();
        expect(fetchPDF.mock.calls.at(0)?.[1]?.signal?.aborted).toBe(true);
        await act(async () => {
            finishDownload(createDownload());
            await Promise.resolve();
        });

        // Then no temporary file is left behind and nothing is stored
        expect(createObjectURL).not.toHaveBeenCalled();
        expect(putFile).not.toHaveBeenCalled();
    });

    it('keeps the open PDF when the session is renewed, and deletes the temporary file when it closes', async () => {
        // Given an open PDF
        const {result, rerender, unmount} = openPDF(SOURCE_URL);
        await waitFor(() => expect(result.current).toBe('blob:pdf-1'));

        // When the session gets a new token, which changes only the token in the URL
        rerender({url: RENEWED_SOURCE_URL});

        // Then the same file stays open, so the reader keeps their page
        expect(result.current).toBe('blob:pdf-1');
        expect(revokeObjectURL).not.toHaveBeenCalled();
        expect(fetchPDF).toHaveBeenCalledTimes(1);

        // When it closes, the temporary file is deleted so it doesn't stay in memory
        unmount();
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:pdf-1');
    });

    it('never shows the previous PDF while another one loads', async () => {
        // Given an open PDF
        const {result, rerender} = openPDF(SOURCE_URL);
        await waitFor(() => expect(result.current).toBe('blob:pdf-1'));

        // When the viewer switches to another PDF
        rerender({url: OTHER_SOURCE_URL});

        // Then the first one is gone right away and its temporary file is deleted
        expect(result.current).toBeUndefined();
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:pdf-1');
        await waitFor(() => expect(result.current).toBe('blob:pdf-2'));
    });

    it.each([
        ['a file without a token', LOCAL_URL, undefined],
        ['no file', undefined, undefined],
        ['a file the viewer has to download itself', SOURCE_URL, false],
    ])('passes %s through unchanged', (_, sourceURL, canStore) => {
        // Given a file the cache is not for
        // When it is opened
        const {result} = openPDF(sourceURL, canStore);

        // Then the viewer gets the same URL at once and nothing is requested
        expect(result.current).toBe(sourceURL);
        expect(fetchPDF).not.toHaveBeenCalled();
    });
});
