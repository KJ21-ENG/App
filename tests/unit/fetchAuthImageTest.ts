import fetchAuthImage from '@libs/fetchAuthImage.web';

import CONFIG from '@src/CONFIG';
import CONST from '@src/CONST';

import createMock from '../utils/createMock';
import {getGlobalFetchMock} from '../utils/TestHelper';

const ENCRYPTED_TOKEN = 'a+b/c=';
const RECEIPT_URL = `${CONFIG.EXPENSIFY.EXPENSIFY_URL}receipts/w_receipt.jpg`;
const TOKEN_HEADERS = {headers: {[CONST.CHAT_ATTACHMENT_TOKEN_KEY]: ENCRYPTED_TOKEN}};

describe('fetchAuthImage', () => {
    const originalFetch = global.fetch;
    const mockFetch = getGlobalFetchMock();
    const receiptResponse = createMock<Response>({ok: true});

    beforeEach(() => {
        mockFetch.mockReset();
        mockFetch.mockResolvedValue(receiptResponse);
        global.fetch = mockFetch;
    });

    afterAll(() => {
        global.fetch = originalFetch;
    });

    it('sends the token in the request body to an Expensify server on another host', async () => {
        // Given a receipt on an Expensify server that is not the host of the app
        // When it is downloaded
        const response = await fetchAuthImage(RECEIPT_URL, ENCRYPTED_TOKEN);

        // Then one request brings it. It has no custom header, which would make the browser ask the server for permission first,
        // and its URL doesn't hold the token
        expect(response).toBe(receiptResponse);
        expect(mockFetch).toHaveBeenCalledTimes(1);
        expect(mockFetch).toHaveBeenCalledWith(RECEIPT_URL, {method: CONST.NETWORK.METHOD.POST, body: new URLSearchParams({encryptedAuthToken: ENCRYPTED_TOKEN})});
    });

    it.each(['/receipts/w_receipt.jpg', '/chat-attachments/1/w_photo.jpg.1024.jpg'])('sends the token in a header on the host of the app: %s', async (url) => {
        // Given an image on the host of the app, where the browser never asks for permission
        // When it is downloaded
        await fetchAuthImage(url, ENCRYPTED_TOKEN);

        // Then it is a GET request, which the service worker can save
        expect(mockFetch).toHaveBeenCalledTimes(1);
        expect(mockFetch).toHaveBeenCalledWith(url, TOKEN_HEADERS);
    });

    it.each([
        ['is refused', () => Promise.resolve(createMock<Response>({ok: false, status: CONST.HTTP_STATUS.UNAUTHORIZED}))],
        ['fails', () => Promise.reject(new TypeError('Failed to fetch'))],
    ])('sends the token in a header when the request with the body %s', async (_, getFirstResponse) => {
        // Given a server that doesn't answer the first request with the image
        mockFetch.mockImplementationOnce(getFirstResponse);

        // When the image is downloaded
        const response = await fetchAuthImage(RECEIPT_URL, ENCRYPTED_TOKEN);

        // Then the request with the header brings it
        expect(response).toBe(receiptResponse);
        expect(mockFetch).toHaveBeenCalledTimes(2);
        expect(mockFetch).toHaveBeenLastCalledWith(RECEIPT_URL, TOKEN_HEADERS);
    });

    it('sends no token to a host outside Expensify', async () => {
        // Given an image on a host that is not an Expensify server
        const url = 'https://attacker.example/receipt.jpg';

        // When it is downloaded
        await fetchAuthImage(url, ENCRYPTED_TOKEN);

        // Then that host never sees the token
        expect(mockFetch).toHaveBeenCalledTimes(1);
        expect(mockFetch).toHaveBeenCalledWith(url);
    });
});
