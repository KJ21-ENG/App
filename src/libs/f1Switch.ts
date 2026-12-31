import Log from './Log';

/**
 * TEST BUILD ONLY (lane F1, round R33). The two sides take turns inside one app process: every opened chat gets the next one.
 * today = as shipped, the report cards get new expense lists on every render
 * fix = the payer is compared by who pays (reportPreviewPolicySelector and computeReportAttributes)
 * The second half times the rendering of the chat's parts, the same on both sides.
 */
type Side = 'today' | 'fix';
const SIDES: Side[] = ['today', 'fix'];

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

/** Build 5: the card lists and the violations hook work as shipped on both sides */
function isTodaySide() {
    return true;
}

/** Build 5: the payer is compared by who pays, not by the achAccount object */
function isFlipFixed() {
    return f1.side === 'fix';
}

/** Build 5: every server answer is written as shipped */
function isWorkspaceStill() {
    return false;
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

let attributesCount = 0;

/** Counts one report whose name and status are computed again */
function countAttributes() {
    attributesCount += 1;
}

/** Runs one computation of the report attributes and logs its time, the number of reports and which inputs were new (names of Onyx collections, no IDs) */
function timeAttributes<T>(inputs: Iterable<string>, compute: () => T): T {
    attributesCount = 0;
    const start = performance.now();
    const result = compute();
    const time = performance.now() - start;
    if (time >= 3 || attributesCount >= 5) {
        Log.info(`[F1] attributes ${attributesCount} reports ${Math.round(time)} ms, new: ${Array.from(inputs).join(' ')}`);
    }
    return result;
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

export {countAttributes, countReason, endPart, flipSide, isFlipFixed, isTodaySide, isWorkspaceStill, startPart, timeAttributes};
