import CONST from '@src/CONST';

import addEncryptedAuthTokenToURL from './addEncryptedAuthTokenToURL';
import canSendAuthTokenToURL from './canSendAuthTokenToURL';
import {isSharedProductHost} from './ExperienceCookie';

/**
 * Downloads a private image on the web.
 *
 * With the token in a header, the browser first asks another host for permission (a CORS preflight), again for every image.
 * With the token in the URL it doesn't, so the image arrives sooner. PDFs, videos and downloads send the token the same way.
 * The app's own host never needs that permission. The header stays there, so the service worker saves the image without the token.
 */
function fetchAuthImage(url: string, encryptedAuthToken: string): Promise<Response> {
    if (!canSendAuthTokenToURL(url)) {
        return fetch(url);
    }

    const isOnAppHost = url.startsWith('/') || isSharedProductHost();
    if (isOnAppHost) {
        return fetch(url, {headers: {[CONST.CHAT_ATTACHMENT_TOKEN_KEY]: encryptedAuthToken}});
    }

    return fetch(addEncryptedAuthTokenToURL(url, encryptedAuthToken, url.includes('?')));
}

export default fetchAuthImage;
