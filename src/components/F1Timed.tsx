import {endPart, flipSide, startPart} from '@libs/f1Switch';

import React, {useState} from 'react';

type F1TimedProps = {
    /** Name of the part in the log */
    name: string;

    /** The part to time */
    children: React.ReactNode;
};

function Start({name}: {name: string}) {
    'use no memo';

    startPart(name);
    return null;
}

function End({name}: {name: string}) {
    'use no memo';

    endPart(name);
    return null;
}

/** TEST BUILD ONLY: times the rendering of its children. React renders siblings in order, so End runs after the whole part. */
function F1Timed({name, children}: F1TimedProps) {
    'use no memo';

    return (
        <>
            <Start name={name} />
            {children}
            <End name={name} />
        </>
    );
}

/** TEST BUILD ONLY: a chat that mounts gets the next side. Rendered before the messages. */
function F1Flip() {
    'use no memo';

    useState(flipSide);
    return null;
}

export default F1Timed;
export {F1Flip};
