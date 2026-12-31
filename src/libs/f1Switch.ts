import Log from './Log';

/**
 * TEST BUILD ONLY (lane F1, round R33). The two sides take turns inside one app process: every opened chat gets the next one.
 * No timers and no counters, only the one log line that names the side.
 */
type Side = 'today' | 'cards' | 'payer' | 'both';

/** Blocks of three: chat-list rows stay mounted when the side changes, so the first chat after a change is a warm-up */
const SIDES: Side[] = ['today', 'today', 'today', 'payer', 'payer', 'payer'];

const f1: {side: Side; count: number} = {side: 'today', count: 0};

function flipSide(): Side {
    f1.side = SIDES.at(f1.count % SIDES.length) ?? 'today';
    f1.count += 1;
    Log.info(`[F1] arm ${f1.side} number ${f1.count}`);
    return f1.side;
}

/** The report card is the shipped file */
function isTodaySide() {
    return f1.side === 'today' || f1.side === 'payer';
}

/** The payer is compared by who pays, not by the achAccount object */
function isFlipFixed() {
    return f1.side === 'payer' || f1.side === 'both';
}

export {flipSide, isFlipFixed, isTodaySide};
