import CONST from '@src/CONST';

import canSendAuthTokenToURL from './canSendAuthTokenToURL';
import {isURLOnOrigin} from './Url';

/**
 * Downloads a private image on the web.
 *
 * With the token in a header, the browser first asks another host for permission (a CORS preflight), again for every image.
 * A POST request with the token in its form body doesn't need that, so the image arrives sooner, and the URL stays free of the token.
 * The app's own host never asks for permission. The header stays there, because the service worker only saves GET requests.
 */
async function fetchAuthImage(url: string, encryptedAuthToken: string): Promise<Response> {
    if (!canSendAuthTokenToURL(url)) {
        return fetch(url);
    }

    const isOnAppHost = url.startsWith('/') || isURLOnOrigin(url, window.location.origin);
    if (!isOnAppHost) {
        try {
            const response = await fetch(url, {method: CONST.NETWORK.METHOD.POST, body: new URLSearchParams({encryptedAuthToken})});
            if (response.ok) {
                return response;
            }
        } catch {
            // The request with the header below reports the failure
        }
    }

    return fetch(url, {headers: {[CONST.CHAT_ATTACHMENT_TOKEN_KEY]: encryptedAuthToken}});
}

export default fetchAuthImage;
