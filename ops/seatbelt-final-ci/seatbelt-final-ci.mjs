// Helper for seatbelt-final-ci.yml. Installed in KJ21-ENG/App at ops/seatbelt-final-ci/seatbelt-final-ci.mjs on the
// workflow's own ref; the workflow copies it out of the trusted checkout before using it, so candidate code never
// replaces it. Node built-ins only.
//   targets <targets-json> <control>               validate targets and the control file, print one path per line
//   fullrun <base>                                 print true when a changed path matches .github/fullTestRunPaths.yml
//   ghactions <base>                               print true when a changed path matches the pull_request paths of
//                                                  .github/workflows/validateGithubActions.yml
//   counts <targets-json> <control> <lint.json> <out.json>
//                                                  per-target rule counts from the lint JSON report; exit 1 if any is
//                                                  high, the report has no messages, or the control file reads 0;
//                                                  counts.json also lists each target's flagged {line, column}
//   result <counts.json> <needs-json> <sha> <out>  final result.json with every job's outcome; exit 1 unless all passed
//                                                  (with COUNTS_ONLY=true only validate and counts must pass)
import {spawnSync} from 'node:child_process';
import {existsSync, lstatSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {matchesGlob, relative, resolve} from 'node:path';

const RULE = '@typescript-eslint/no-unsafe-type-assertion';
const OPTIONAL_JOBS = new Set(['build-web']); // skipped unless its input asks for it
const COUNTS_ONLY_JOBS = new Set(['validate', 'counts']); // the only jobs a counts_only run runs
const SAFE_PATH = /^[A-Za-z0-9_@()[\]. +-]+(\/[A-Za-z0-9_@()[\]. +-]+)*$/;

function checkFile(path, label) {
    if (!SAFE_PATH.test(path) || path.split('/').some((p) => p === '.' || p === '..') || !/\.[cm]?[jt]sx?$/.test(path)) throw new Error(`unsupported ${label} path: ${path}`);
    const abs = resolve(path);
    if (!existsSync(abs) || !lstatSync(abs).isFile() || realpathSync(abs) !== abs) throw new Error(`${label} is not a regular file at this sha: ${path}`);
}

function parseControl(path, targets) {
    checkFile(path, 'control');
    if (path in targets) throw new Error(`control ${path} is a target; pass a control_path outside the targets`);
    return path;
}

function parseTargets(text) {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length || Object.keys(value).length > 200) {
        throw new Error('targets must be a non-empty JSON object');
    }
    for (const [path, count] of Object.entries(value)) {
        if (!Number.isInteger(count) || count < 0) throw new Error(`expected count for ${path} must be an integer >= 0`);
        checkFile(path, 'target');
    }
    return value;
}

function changedPaths(base) {
    const r = spawnSync('git', ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD'], {encoding: 'utf8'});
    if (r.status !== 0) throw new Error('git diff failed');
    return r.stdout.split('\0').filter(Boolean);
}

function fullRun(base) {
    const changed = changedPaths(base);
    const globs = [...readFileSync('.github/fullTestRunPaths.yml', 'utf8').matchAll(/^\s*-\s*['"]?([^'"#\n]+?)['"]?\s*$/gm)].map((m) => m[1]);
    if (!globs.length) throw new Error('no globs in .github/fullTestRunPaths.yml');
    return changed.some((file) => globs.some((g) => matchesGlob(file, g)));
}

// GitHub path filter syntax: * is any run of characters but /, ** any run including /, and **/ also matches no
// folder. Unlike matchesGlob, * and ** also match names that start with a dot, as GitHub's filter does.
function filterRegex(glob) {
    if (/[!?+[\]]/.test(glob)) throw new Error(`unsupported path filter: ${glob}`);
    const body = glob.split(/(\*\*\/|\*\*|\*)/).map((part) => ({'**/': '(?:.*/)?', '**': '.*', '*': '[^/]*'})[part] ?? part.replace(/[.^$()|{}\\]/g, '\\$&')).join('');
    return new RegExp(`^${body}$`);
}

// Upstream runs validateGithubActions.yml (rebuild the JavaScript actions, fail on a diff) only when a pull request
// changes a path in its trigger. The paths are read from the candidate's own copy, so they follow upstream.
function ghActions(base) {
    const text = readFileSync('.github/workflows/validateGithubActions.yml', 'utf8');
    const list = text.match(/^\s*paths:\s*\[([^\]\n]*)\]\s*$/m);
    const globs = list ? list[1].split(',').map((g) => g.trim().replace(/^(['"])(.*)\1$/, '$2')).filter(Boolean) : [];
    if (!globs.length) throw new Error('no paths: [...] list in .github/workflows/validateGithubActions.yml');
    const regexes = globs.map(filterRegex);
    return changedPaths(base).some((file) => regexes.some((r) => r.test(file)));
}

// Seatbelt.ts counts, per file and rule, the ERROR-severity messages that the lint pipeline produced before the
// seatbelt processor ran (countRuleIDs), and writes that number into oxlint.seatbelt.tsv. The workflow runs
// `npm run lint` with SEATBELT_DISABLE=1 and --format=json, so seatbelt leaves those messages as errors and
// writes nothing; counting ERROR messages with this ruleID per file gives the number seatbelt would record.
// A file with no messages counts 0, so a broken report would pass every target: the report must have messages and
// the control file, linted in the same run with a known non-zero count, must not read 0.
// Each message also carries its line and column, so the same pass lists where the rule fired in each file.
function counts(paths, report) {
    const out = Object.fromEntries(paths.map((p) => [p, 0]));
    const lines = Object.fromEntries(paths.map((p) => [p, []]));
    for (const m of report.messages) {
        if (m.ruleID !== RULE || m.severity !== 2) continue;
        const rel = relative(process.cwd(), m.filePath).split('\\').join('/');
        if (!(rel in out)) continue;
        out[rel] += 1;
        lines[rel].push({line: m.line, column: m.column});
    }
    for (const l of Object.values(lines)) l.sort((a, b) => a.line - b.line || a.column - b.column);
    return {counts: out, lines};
}

const [cmd, ...rest] = process.argv.slice(2);
try {
    if (cmd === 'targets' && rest.length === 2) {
        const targets = parseTargets(rest[0]);
        process.stdout.write(`${[...Object.keys(targets), parseControl(rest[1], targets)].join('\n')}\n`);
    } else if (cmd === 'fullrun' && rest.length === 1 && /^[0-9a-f]{40}$/.test(rest[0])) {
        process.stdout.write(`${fullRun(rest[0])}\n`);
    } else if (cmd === 'ghactions' && rest.length === 1 && /^[0-9a-f]{40}$/.test(rest[0])) {
        process.stdout.write(`${ghActions(rest[0])}\n`);
    } else if (cmd === 'counts' && rest.length === 4) {
        const targets = parseTargets(rest[0]);
        const control = parseControl(rest[1], targets);
        const report = JSON.parse(readFileSync(rest[2], 'utf8'));
        if (!Array.isArray(report.messages)) throw new Error('lint report has no messages array');
        if (!report.messages.length) throw new Error('lint report has no messages at all; the lint run or its JSON output is broken');
        const {counts: all, lines} = counts([...Object.keys(targets), control], report);
        const controlCount = all[control];
        delete all[control];
        delete lines[control];
        const over = Object.entries(targets).filter(([p, n]) => all[p] > n).map(([p, n]) => ({path: p, expected: n, actual: all[p]}));
        writeFileSync(rest[3], JSON.stringify({counts: all, expected: targets, over, control: {path: control, count: controlCount}, lines}));
        for (const [p, n] of Object.entries(all)) console.log(`${n <= targets[p] ? 'ok  ' : 'HIGH'} ${p}: ${n} (expected <= ${targets[p]})`);
        console.log(`${controlCount > 0 ? 'ok  ' : 'ZERO'} control ${control}: ${controlCount} (must be > 0)`);
        if (controlCount === 0) console.error(`control ${control} read 0: the count is broken, or the file has no casts left (pass another control_path)`);
        process.exitCode = over.length || controlCount === 0 ? 1 : 0;
    } else if (cmd === 'result' && rest.length === 4) {
        const needs = JSON.parse(rest[1]);
        const c = existsSync(rest[0]) ? JSON.parse(readFileSync(rest[0], 'utf8')) : null;
        const jobs = Object.fromEntries(Object.entries(needs).map(([name, v]) => [name, v.result]));
        const countsOnly = process.env.COUNTS_ONLY === 'true';
        const optional = (name) => OPTIONAL_JOBS.has(name) || (countsOnly && !COUNTS_ONLY_JOBS.has(name));
        const ok = c !== null && c.over.length === 0 && c.control?.count > 0 && Object.entries(jobs).every(([name, r]) => r === 'success' || (optional(name) && r === 'skipped'));
        const result = {sha: rest[2], ok, countsOnly, jobs, counts: c?.counts ?? null, expected: c?.expected ?? null, over: c?.over ?? null, control: c?.control ?? null, lines: c?.lines ?? null,
            run: {repository: process.env.GITHUB_REPOSITORY, id: Number(process.env.GITHUB_RUN_ID), attempt: Number(process.env.GITHUB_RUN_ATTEMPT)}};
        writeFileSync(rest[3], JSON.stringify(result, null, 1));
        console.log(JSON.stringify(result, null, 1));
        process.exitCode = ok ? 0 : 1;
    } else {
        throw new Error('usage: targets|fullrun|ghactions|counts|result');
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
