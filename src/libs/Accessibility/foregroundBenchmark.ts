// Scratch-build measurement only. Output is aggregate timing and counts; no account, report, or control identifiers are logged.
import navigationRef from '@libs/Navigation/navigationRef';
import {useLayoutEffect, useRef} from 'react';

type State = 'enabled' | 'disabled' | 'unknown';
type FocusPath = {index?: number; routes: ReadonlyArray<{key?: string; state?: FocusPath}>};
type Target = {route: string | null; hasFocusTarget: boolean};
type Instance = {state?: State};
type Bucket = {n: number; selfMs: number; firstRender: number; lastRenderEnd: number; firstCommit: number; lastCommit: number};
type WindowData = {
    id: number;
    t: number;
    wall: number;
    before: State;
    subscribers: number;
    reduceMotionSubscribers: number;
    focused: Set<string>;
    mounted: Record<string, number>;
    marks: Record<string, number>;
    buckets: Record<string, Bucket>;
    instances: Record<string, Set<Instance>>;
};

const mounted = new Map<Instance, Target>();
let current: WindowData | undefined;
let sequence = 0;

function group(route: string | null, hasFocusTarget: boolean, focused: Set<string>) {
    const scope = route === null ? 'noRoute' : focused.has(route) ? 'focusedRoute' : 'otherRoute';
    return scope + (hasFocusTarget ? '.target' : '.noTarget');
}

function startForegroundWindow(before: State, subscribers: number, reduceMotionSubscribers: number) {
    const t = performance.now();
    const wall = Date.now();
    const focused = new Set<string>();
    let state: FocusPath | undefined = navigationRef.isReady() ? navigationRef.getRootState() : undefined;
    while (state) {
        const route: FocusPath['routes'][number] | undefined = state.routes[state.index ?? 0];
        if (!route) {
            break;
        }
        if (route.key) {
            focused.add(route.key);
        }
        state = route.state;
    }
    const groups: Record<string, number> = {};
    for (const target of mounted.values()) {
        const key = group(target.route, target.hasFocusTarget, focused);
        groups[key] = (groups[key] ?? 0) + 1;
    }
    const sample: WindowData = {id: ++sequence, t, wall, before, subscribers, reduceMotionSubscribers, focused, mounted: groups, marks: {}, buckets: {}, instances: {}};
    current = sample;
    sample.marks.setupEnd = performance.now() - t;
    setTimeout(() => {
        const superseded = current !== sample;
        if (!superseded) {
            current = undefined;
        }
        const {focused: _focused, instances, buckets, ...data} = sample;
        const committedControls = Object.fromEntries(Object.entries(instances).map(([key, controls]) => [key, controls.size]));
        console.warn('[A11Y_FG_QA] ' + JSON.stringify({...data, event: 'window', committedControls, superseded, flushWall: Date.now(), flushPerf: performance.now()}));
        for (const [key, bucket] of Object.entries(buckets)) {
            console.warn('[A11Y_FG_QA] ' + JSON.stringify({event: 'bucket', id: sample.id, key, ...bucket}));
        }
        console.warn('[A11Y_FG_QA] ' + JSON.stringify({event: 'done', id: sample.id, count: Object.keys(buckets).length}));
    }, 2500);
}

function markForeground(name: string) {
    if (current) {
        current.marks[name] = performance.now() - current.t;
    }
}

// The use-prefixed calls are intentional: the compiler must evaluate them on every actual component render.
function useForegroundRenderStart(): number {
    'use no memo';
    return current ? performance.now() : -1;
}

function useForegroundCommit(start: number, state: State, route: string | null, hasFocusTarget: boolean) {
    'use no memo';
    const end = start < 0 ? -1 : performance.now();
    const sample = current;
    const ref = useRef<Instance>({});
    useLayoutEffect(() => {
        const instance = ref.current;
        mounted.set(instance, {route, hasFocusTarget});
        return () => { mounted.delete(instance); };
    }, [route, hasFocusTarget]);
    // Only committed renders contribute. No per-button logging; the self-time excludes descendants, layout and this hook.
    useLayoutEffect(() => {
        const instance = ref.current;
        const previous = instance.state;
        instance.state = state;
        if (start < 0 || !sample || sample !== current || start < sample.t || start - sample.t > 1000) {
            return;
        }
        const kind = group(route, hasFocusTarget, sample.focused);
        const key = kind + ':' + (previous ?? 'mount') + '>' + state;
        const commit = performance.now() - sample.t;
        const bucket = sample.buckets[key] ?? {n: 0, selfMs: 0, firstRender: start - sample.t, lastRenderEnd: 0, firstCommit: commit, lastCommit: 0};
        bucket.n++;
        bucket.selfMs += end - start;
        bucket.firstRender = Math.min(bucket.firstRender, start - sample.t);
        bucket.lastRenderEnd = Math.max(bucket.lastRenderEnd, end - sample.t);
        bucket.lastCommit = commit;
        sample.buckets[key] = bucket;
        (sample.instances[kind] ??= new Set()).add(instance);
    });
}

export {markForeground, startForegroundWindow, useForegroundCommit, useForegroundRenderStart};
