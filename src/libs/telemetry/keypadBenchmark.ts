// Fork QA only. Measure one key from the existing JS handler to its amount-field layout effect.
// Frame timing is measured on the phone independently. Never log the amount or any account data.
import {useLayoutEffect} from 'react';

type Sample = {
    id: number;
    kind: 'digit' | 'decimal' | 'backspace';
    start: number;
    startWall: number;
    padButtonCalls: number;
    otherButtonCalls: number;
    complete?: number;
    length?: number;
    status?: 'layout' | 'superseded' | 'no-layout';
};

const keyButtonIDs = new Set(['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '<'].map((key) => 'button_' + key));
let ordinal = 0;
let active: Sample | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const finished: Sample[] = [];

function flush() {
    if (active) {
        active.status = 'no-layout';
        finished.push(active);
        active = undefined;
    }
    timer = undefined;
    for (const sample of finished.splice(0)) {
        console.warn('[KEYPAD_QA] ' + JSON.stringify({...sample, flushPerf: performance.now(), flushWall: Date.now()}));
    }
}

function beginKeypadPress(key: string) {
    const start = performance.now();
    if (timer) {
        clearTimeout(timer);
    }
    if (active) {
        active.status = 'superseded';
        finished.push(active);
    }
    active = {id: ++ordinal, kind: key === '<' ? 'backspace' : key === '.' ? 'decimal' : 'digit', start, startWall: Date.now(), padButtonCalls: 0, otherButtonCalls: 0};
    // Emit after input is idle; the actual per-press start and commit clocks are in the stored sample.
    timer = setTimeout(flush, 1800);
}

function useKeypadRenderCount(testID: string | undefined) {
    'use no memo';
    if (active) {
        if (testID && keyButtonIDs.has(testID)) {
            active.padButtonCalls++;
        } else {
            active.otherButtonCalls++;
        }
    }
}

function useKeypadCommit(value: string) {
    'use no memo';
    useLayoutEffect(() => {
        if (!active) {
            return;
        }
        active.complete = performance.now();
        active.length = value.length;
        active.status = 'layout';
        finished.push(active);
        active = undefined;
    }, [value]);
}

export {beginKeypadPress, useKeypadCommit, useKeypadRenderCount};
