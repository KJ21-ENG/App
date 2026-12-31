import Log from './Log';

/**
 * TEST BUILD ONLY (lane F1, round R33). The two sides take turns inside one app process: every opened chat gets the next one.
 * today = as shipped, the report cards get new expense lists on every render
 * still = as shipped, but the workspace in the answers of OpenReport and OpenDraftWorkspaceRequest is not written again
 * both = still, and the card lists are kept between renders
 * The second half times the rendering of the chat's parts, the same on both sides.
 */
type Side = 'today' | 'still' | 'both';
const SIDES: Side[] = ['today', 'still', 'both'];

type OpenPart = {name: string; start: number; inner: number};

const f1: {side: Side; count: number; timer?: ReturnType<typeof setTimeout>; reasonTimer?: ReturnType<typeof setTimeout>} = {side: 'today', count: 0};
const reasons = new Map<string, number>();
const openParts: OpenPart[] = [];
const totals = new Map<string, {count: number; time: number}>();

function flipSide(): Side {
    f1.side = SIDES.at(f1.count % SIDES.length) ?? 'today';
    f1.count += 1;
    Log.info(`[F1] arm ${f1.side} number ${f1.count}`);
    return f1.side;
}

/** The report cards and the violations work as shipped on every side but "both" */
function isTodaySide() {
    return f1.side !== 'both';
}

/** On "still" and "both" a server answer does not write the workspace again */
function isWorkspaceStill() {
    return f1.side !== 'today';
}

function logTotals() {
    f1.timer = undefined;
    openParts.length = 0;
    const text = Array.from(totals, ([name, {count, time}]) => `${name} ${count}x ${Math.round(time)} ms`).join(', ');
    totals.clear();
    Log.info(`[F1] drawn ${text}`);
}

function logReasons() {
    f1.reasonTimer = undefined;
    const text = Array.from(reasons, ([name, count]) => `${name} ${count}`).join(', ');
    reasons.clear();
    Log.info(`[F1] why ${text}`);
}

function countReason(name: string) {
    reasons.set(name, (reasons.get(name) ?? 0) + 1);
    f1.reasonTimer ??= setTimeout(logReasons, 150);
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

export {countReason, endPart, flipSide, isTodaySide, isWorkspaceStill, startPart};
