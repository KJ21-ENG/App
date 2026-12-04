// Helper for seatbelt-final-ci.yml. Installed in KJ21-ENG/App at ops/seatbelt-final-ci/seatbelt-final-ci.mjs on the
// workflow's own ref; the workflow copies it out of the trusted checkout before using it, so candidate code never
// replaces it. Node built-ins only.
//   targets <targets-json>                         validate targets, print one path per line
//   fullrun <base>                                 print true when a changed path matches .github/fullTestRunPaths.yml
//   counts <targets-json> <lint.json> <out.json>   per-target rule counts from the lint JSON report; exit 1 if any is high
//   result <counts.json> <needs-json> <sha> <out>  final result.json with every job's outcome; exit 1 unless all passed
import {spawnSync} from 'node:child_process';
import {existsSync, lstatSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {matchesGlob, relative, resolve} from 'node:path';

const RULE = '@typescript-eslint/no-unsafe-type-assertion';
const SAFE_PATH = /^[A-Za-z0-9_@()[\]. +-]+(\/[A-Za-z0-9_@()[\]. +-]+)*$/;

function parseTargets(text) {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length || Object.keys(value).length > 200) {
        throw new Error('targets must be a non-empty JSON object');
    }
    for (const [path, count] of Object.entries(value)) {
        if (!SAFE_PATH.test(path) || path.split('/').some((p) => p === '.' || p === '..') || !/\.[cm]?[jt]sx?$/.test(path)) throw new Error(`unsupported target path: ${path}`);
        if (!Number.isInteger(count) || count < 0) throw new Error(`expected count for ${path} must be an integer >= 0`);
        const abs = resolve(path);
        if (!existsSync(abs) || !lstatSync(abs).isFile() || realpathSync(abs) !== abs) throw new Error(`target is not a regular file at this sha: ${path}`);
    }
    return value;
}

function fullRun(base) {
    const r = spawnSync('git', ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD'], {encoding: 'utf8'});
    if (r.status !== 0) throw new Error('git diff failed');
    const changed = r.stdout.split('\0').filter(Boolean);
    const globs = [...readFileSync('.github/fullTestRunPaths.yml', 'utf8').matchAll(/^\s*-\s*['"]?([^'"#\n]+?)['"]?\s*$/gm)].map((m) => m[1]);
    if (!globs.length) throw new Error('no globs in .github/fullTestRunPaths.yml');
    return changed.some((file) => globs.some((g) => matchesGlob(file, g)));
}

// Seatbelt.ts counts, per file and rule, the ERROR-severity messages that the lint pipeline produced before the
// seatbelt processor ran (countRuleIDs), and writes that number into oxlint.seatbelt.tsv. The workflow runs
// `npm run lint` with SEATBELT_DISABLE=1 and --format=json, so seatbelt leaves those messages as errors and
// writes nothing; counting ERROR messages with this ruleID per file gives the number seatbelt would record.
function counts(targets, report) {
    const out = Object.fromEntries(Object.keys(targets).map((p) => [p, 0]));
    for (const m of report.messages) {
        if (m.ruleID !== RULE || m.severity !== 2) continue;
        const rel = relative(process.cwd(), m.filePath).split('\\').join('/');
        if (rel in out) out[rel] += 1;
    }
    return out;
}

const [cmd, ...rest] = process.argv.slice(2);
try {
    if (cmd === 'targets' && rest.length === 1) {
        process.stdout.write(`${Object.keys(parseTargets(rest[0])).join('\n')}\n`);
    } else if (cmd === 'fullrun' && rest.length === 1 && /^[0-9a-f]{40}$/.test(rest[0])) {
        process.stdout.write(`${fullRun(rest[0])}\n`);
    } else if (cmd === 'counts' && rest.length === 3) {
        const targets = parseTargets(rest[0]);
        const report = JSON.parse(readFileSync(rest[1], 'utf8'));
        if (!Array.isArray(report.messages)) throw new Error('lint report has no messages array');
        const c = counts(targets, report);
        const over = Object.entries(targets).filter(([p, n]) => c[p] > n).map(([p, n]) => ({path: p, expected: n, actual: c[p]}));
        writeFileSync(rest[2], JSON.stringify({counts: c, expected: targets, over}));
        for (const [p, n] of Object.entries(c)) console.log(`${n <= targets[p] ? 'ok  ' : 'HIGH'} ${p}: ${n} (expected <= ${targets[p]})`);
        process.exitCode = over.length ? 1 : 0;
    } else if (cmd === 'result' && rest.length === 4) {
        const needs = JSON.parse(rest[1]);
        const c = existsSync(rest[0]) ? JSON.parse(readFileSync(rest[0], 'utf8')) : null;
        const jobs = Object.fromEntries(Object.entries(needs).map(([name, v]) => [name, v.result]));
        const ok = c !== null && c.over.length === 0 && Object.values(jobs).every((r) => r === 'success');
        const result = {sha: rest[2], ok, jobs, counts: c?.counts ?? null, expected: c?.expected ?? null, over: c?.over ?? null,
            run: {repository: process.env.GITHUB_REPOSITORY, id: Number(process.env.GITHUB_RUN_ID), attempt: Number(process.env.GITHUB_RUN_ATTEMPT)}};
        writeFileSync(rest[3], JSON.stringify(result, null, 1));
        console.log(JSON.stringify(result, null, 1));
        process.exitCode = ok ? 0 : 1;
    } else {
        throw new Error('usage: targets|fullrun|counts|result');
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
