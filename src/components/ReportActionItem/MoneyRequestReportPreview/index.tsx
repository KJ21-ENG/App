import {isTodaySide} from '@libs/f1Switch';

import React, {useState} from 'react';

import type {MoneyRequestReportPreviewProps} from './types';

import Fixed from './Fixed';
import Shipped from './Shipped';

/** TEST BUILD ONLY (lane F1, round R33): Shipped.tsx is the file as it is on main, Fixed.tsx is the same file with T1's fix.diff */
function MoneyRequestReportPreview(props: MoneyRequestReportPreviewProps) {
    const [isToday] = useState(isTodaySide);

    return isToday ? <Shipped {...props} /> : <Fixed {...props} />;
}

export default MoneyRequestReportPreview;
