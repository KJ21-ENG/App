import {isSharedProductHost} from '@libs/ExperienceCookie';
import fetchAuthImage from '@libs/fetchAuthImage';

import CONFIG from '@src/CONFIG';
import CONST from '@src/CONST';

import {getGlobalFetchMock} from '../utils/TestHelper';

jest.mock('@libs/ExperienceCookie');

const mockIsSharedProductHost = jest.mocked(isSharedProductHost);

const ENCRYPTED_TOKEN = 'a+b/c=';
const ENCODED_TOKEN = 'a%2Bb%2Fc%3D';
const RECEIPT_URL = `${CONFIG.EXPENSIFY.EXPENSIFY_URL}receipts/w_receipt.jpg`;

describe('fetchAuthImage', () => {
    const originalFetch = global.fetch;
    const mockFetch = getGlobalFetchMock();

    beforeEach(() => {
        mockFetch.mockClear();
        mockIsSharedProductHost.mockReturnValue(false);
        global.fetch = mockFetch;
    });

    afterAll(() => {
        global.fetch = originalFetch;
    });

    it('sends the token in the URL to an Expensify server on another host', async () => {
        // Given a receipt on an Expensify server that is not the host of the app
        // When it is downloaded
        await fetchAuthImage(RECEIPT_URL, ENCRYPTED_TOKEN);

        // Then the request has no custom header, which would make the browser ask the server for permission first
        expect(mockFetch).toHaveBeenCalledTimes(1);
        expect(mockFetch).toHaveBeenCalledWith(`${RECEIPT_URL}?encryptedAuthToken=${ENCODED_TOKEN}`);
    });

    it('adds the token to a URL that already has parameters', async () => {
        // Given a URL with a query string
        // When it is downloaded
        await fetchAuthImage(`${RECEIPT_URL}?size=320`, ENCRYPTED_TOKEN);

        // Then the token joins that query string
        expect(mockFetch).toHaveBeenCalledWith(`${RECEIPT_URL}?size=320&encryptedAuthToken=${ENCODED_TOKEN}`);
    });

    it('keeps the token in the header on the host that serves both products', async () => {
        // Given a receipt on the host of the app, where the browser never asks for permission
        mockIsSharedProductHost.mockReturnValue(true);

        // When it is downloaded
        await fetchAuthImage(RECEIPT_URL, ENCRYPTED_TOKEN);

        // Then the service worker sees a URL without the token
        expect(mockFetch).toHaveBeenCalledWith(RECEIPT_URL, {headers: {[CONST.CHAT_ATTACHMENT_TOKEN_KEY]: ENCRYPTED_TOKEN}});
    });

    it('sends no token to a host outside Expensify', async () => {
        // Given an image on a host that is not an Expensify server
        const url = 'https://attacker.example/receipt.jpg';

        // When it is downloaded
        await fetchAuthImage(url, ENCRYPTED_TOKEN);

        // Then that host never sees the token
        expect(mockFetch).toHaveBeenCalledWith(url);
    });

    it('sends the header for a relative URL', async () => {
        // Given a receipt that the web proxy serves
        // When it is downloaded
        await fetchAuthImage('/receipts/w_receipt.jpg', ENCRYPTED_TOKEN);

        // Then the token is in the header
        expect(mockFetch).toHaveBeenCalledWith('/receipts/w_receipt.jpg', {headers: {[CONST.CHAT_ATTACHMENT_TOKEN_KEY]: ENCRYPTED_TOKEN}});
    });
});
