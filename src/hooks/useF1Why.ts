import {countReason} from '@libs/f1Switch';

import {useEffect, useRef} from 'react';

/** TEST BUILD ONLY: after every render counts whether the component was drawn for the first time or again, and which of the values are new since the last time. "inside" = none of them. */
function useF1Why(name: string, values: Record<string, unknown>) {
    'use no memo';

    const previous = useRef<Record<string, unknown> | undefined>(undefined);
    useEffect(() => {
        const before = previous.current;
        previous.current = values;
        if (!before) {
            countReason(`${name} first`);
            return;
        }
        const changed = Object.keys(values).filter((key) => values[key] !== before[key]);
        countReason(`${name} again`);
        for (const key of changed.length > 0 ? changed : ['inside']) {
            countReason(`${name}.${key}`);
        }
    });
}

export default useF1Why;
