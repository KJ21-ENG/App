import Log from './Log';

/**
 * TEST BUILD ONLY (lane F1, round R33). The two sides take turns inside one app process: every opened chat gets the next one.
 * No timers and no counters, only the one log line that names the side.
 */
type Side = 'today' | 'cards';

/** In turns: only the report cards differ, and every opened chat mounts them new */
const SIDES: Side[] = ['today', 'cards'];

const f1: {side: Side; count: number} = {side: 'today', count: 0};

function flipSide(): Side {
    f1.side = SIDES.at(f1.count % SIDES.length) ?? 'today';
    f1.count += 1;
    Log.info(`[F1] arm ${f1.side} number ${f1.count}`);
    return f1.side;
}

/** The report card is the shipped file */
function isTodaySide() {
    return f1.side === 'today';
}

export {flipSide, isTodaySide};
