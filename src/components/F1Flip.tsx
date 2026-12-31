import {flipSide} from '@libs/f1Switch';

import {useState} from 'react';

/** TEST BUILD ONLY: a chat that mounts gets the next side. Rendered before the messages. */
function F1Flip() {
    'use no memo';

    useState(flipSide);
    return null;
}

export default F1Flip;
