import Log from './Log';

/**
 * TEST BUILD ONLY (lane F1, round R33). The two sides take turns inside one app process: every opened chat gets the next one.
 * today = as shipped, the report cards get new expense lists on every render
 * cards = the lists are kept between renders
 * The second half times the rendering of the chat's parts, the same on both sides.
 */
type Side = 'today' | 'cards';

type OpenPart = {name: string; start: number; inner: number};

const f1: {side: Side; count: number; timer?: ReturnType<typeof setTimeout>} = {side: 'today', count: 0};
const openParts: OpenPart[] = [];
const totals = new Map<string, {count: number; time: number}>();

function flipSide(): Side {
    f1.side = f1.count % 2 === 0 ? 'today' : 'cards';
    f1.count += 1;
    Log.info(`[F1] arm ${f1.side} number ${f1.count}`);
    return f1.side;
}

function isTodaySide() {
    return f1.side === 'today';
}

function logTotals() {
    f1.timer = undefined;
    openParts.length = 0;
    const text = Array.from(totals, ([name, {count, time}]) => `${name} ${count}x ${Math.round(time)} ms`).join(', ');
    totals.clear();
    Log.info(`[F1] drawn ${text}`);
}

function startPart(name: string) {
    openParts.push({name, start: performance.now(), inner: 0});
}

/** Adds the render time of a part without the parts inside it */
function endPart(name: string) {
    let part = openParts.pop();
    while (part && part.name !== name) {
        part = openParts.pop();
    }
    if (!part) {
        return;
    }
    const whole = performance.now() - part.start;
    const parent = openParts.at(-1);
    if (parent) {
        parent.inner += whole;
    }
    const total = totals.get(name) ?? {count: 0, time: 0};
    totals.set(name, {count: total.count + 1, time: total.time + whole - part.inner});
    f1.timer ??= setTimeout(logTotals, 150);
}

export {endPart, flipSide, isTodaySide, startPart};
