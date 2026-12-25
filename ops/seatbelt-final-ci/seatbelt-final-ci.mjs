// Helper for seatbelt-final-ci.yml. Installed in KJ21-ENG/App at ops/seatbelt-final-ci/seatbelt-final-ci.mjs on the
// workflow's own ref; the workflow copies it out of the trusted checkout before using it, so candidate code never
// replaces it. Node built-ins only, except memo-sizes, which loads the head's own compiler from its node_modules.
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
//   memo-sizes <base> <out.json>                   compile each changed .ts/.tsx file at the base and at HEAD with the
//                                                  head's oxc-transform-react and React Compiler config, and compare the
//                                                  memo cache size N of `const $ = _c(N)` per function; exit 1 if a
//                                                  function cached at the base has no memoized match at HEAD, a
//                                                  smaller N, or the base file does not compile. Adds the table to
//                                                  GITHUB_STEP_SUMMARY.
import {spawnSync} from 'node:child_process';
import {appendFileSync, existsSync, lstatSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {matchesGlob, relative, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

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

// Expensify's react-compiler-compliance-check compares lost caching only between functions with the same name
// (scripts/utils/findLostCacheGuards.ts), so an unwrap that deletes `FooImpl` and moves its body into its generic
// wrapper is never compared. memo-sizes compiles both versions the way that file's compile() does, with the head's
// compiler for both, and reads the memo cache size of every compiled function: a function the compiler memoizes
// starts with `const $ = _c(N)`, N being its number of cache slots. Functions are keyed by name inside their parent
// functions (`Outer>inner`), so a nested function never stands in for a top-level one. A memoized base `FooImpl` that
// HEAD no longer has is compared with its wrapper: the one base function next to it that calls or renders it and that
// HEAD still has (useDebounceImpl's wrapper is useDebounceWithControls). The wrapper's own base cache is listed as
// merged.
const MEMO_FILE = /\.tsx?$/;
const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression', 'ObjectMethod', 'ClassMethod']);
const AST_SKIP_KEYS = new Set(['loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments', 'innerComments', 'comments']);

// Paths the compliance check and lint never compile (config/reactCompiler/checkWithOxc.mjs shouldSkipReactCompiler),
// and files the compiler does not read. Each side of a rename is judged on its own path.
const memoPath = (p) => Boolean(p) && MEMO_FILE.test(p) && !p.endsWith('.d.ts') && !(p.startsWith('tests/') || p.includes('/tests/') || p.includes('node_modules/'));

// Changed files as {path, basePath}, each null when that side is not a compiled .ts/.tsx file (added, deleted, or
// renamed into or out of tests/).
function memoChangedFiles(base) {
    const r = spawnSync('git', ['diff', '--name-status', '-z', '-M', '--diff-filter=ADMR', base, 'HEAD'], {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024});
    if (r.status !== 0) throw new Error(`git diff failed: ${r.stderr}`);
    const parts = r.stdout.split('\0').filter(Boolean);
    const files = [];
    for (let i = 0; i < parts.length; ) {
        const status = parts[i++];
        let basePath;
        let path;
        if (status.startsWith('R')) {
            basePath = parts[i++];
            path = parts[i++];
        } else {
            basePath = status === 'A' ? null : parts[i];
            path = status === 'D' ? null : parts[i];
            i++;
        }
        const entry = {basePath: memoPath(basePath) ? basePath : null, path: memoPath(path) ? path : null};
        if (entry.basePath || entry.path) files.push(entry);
    }
    return files;
}

async function loadCompiler() {
    const req = createRequire(resolve('package.json'));
    const {transformSync} = await import(pathToFileURL(req.resolve('oxc-transform-react')).href);
    const version = JSON.parse(readFileSync(req.resolve('oxc-transform-react/package.json'), 'utf8')).version;
    const {parse} = req('@babel/parser');
    const config = req('./config/babel/oxcReactCompilerConfig.js');
    // Same call as compile() in scripts/utils/findLostCacheGuards.ts: undefined when the transform fails.
    const compile = (source, path) => {
        try {
            const out = transformSync(resolve(path), source, {lang: path.endsWith('.tsx') ? 'tsx' : 'ts', reactCompiler: config()});
            return out.fatal || !out.code ? undefined : out.code;
        } catch {
            return undefined;
        }
    };
    return {compile, parse, version};
}

// The size N of a function whose body starts with `const $ = _c(N)`, else null (the compiler did not memoize it).
function cacheSize(fn, cacheFn) {
    const first = fn.body?.type === 'BlockStatement' ? fn.body.body[0] : undefined;
    const init = first?.type === 'VariableDeclaration' ? first.declarations[0]?.init : undefined;
    if (init?.type !== 'CallExpression' || init.callee.type !== 'Identifier' || init.callee.name !== cacheFn) return null;
    const arg = init.arguments[0];
    return arg?.type === 'NumericLiteral' ? arg.value : null;
}

// Every function in the compiled output as Map<key, {bind, parent, size, calls}>. key is `Parent>name`: the name as
// findLostCacheGuards gives it, written `Var:Name` when a named function expression sits in a variable with another
// name, or after the object key it sits under; a key that still repeats gets #2, #3 in source order. bind is the name
// other code calls it by, size is N or null, calls the names the function itself (not a function inside it) calls or
// renders: `name(...)`, `_jsx(name, ...)` or `createElement(name, ...)`. A name only passed along, as in
// `{component: FooImpl}`, is not a call. locals are the names the function declares itself (parameters, variables,
// inner function and class names): a call to one of them is not a call to an outer function of that name.
function memoFunctions(code, parse) {
    const program = parse(code, {sourceType: 'module'}).program;
    const runtime = program.body.find((s) => s.type === 'ImportDeclaration' && s.source.value === 'react/compiler-runtime');
    const cacheFn = runtime?.specifiers.find((s) => s.type === 'ImportSpecifier' && (s.imported.name ?? s.imported.value) === 'c')?.local.name ?? '_c';
    const fns = new Map();
    // Names bound by a parameter or declaration pattern (`a`, `{a, b: c}`, `[a, ...b]`, `a = 1`).
    const patternNames = (p, out) => {
        if (!p) return out;
        if (p.type === 'Identifier') out.add(p.name);
        else if (p.type === 'ObjectPattern') for (const prop of p.properties) patternNames(prop.type === 'RestElement' ? prop.argument : prop.value, out);
        else if (p.type === 'ArrayPattern') for (const el of p.elements) patternNames(el, out);
        else if (p.type === 'AssignmentPattern') patternNames(p.left, out);
        else if (p.type === 'RestElement') patternNames(p.argument, out);
        return out;
    };
    const calleeName = (c) => (c?.type === 'Identifier' ? c.name : c?.type === 'MemberExpression' && !c.computed ? c.property.name : undefined);
    const visit = (node, hint, parent, current) => {
        let childHint = hint;
        let childParent = parent;
        let childCurrent = current;
        if (current && (node.type === 'CallExpression' || node.type === 'OptionalCallExpression')) {
            const callee = calleeName(node.callee);
            if (node.callee.type === 'Identifier') current.calls.add(node.callee.name);
            if ((callee?.startsWith('_jsx') || callee === 'jsx' || callee === 'jsxs' || callee === 'createElement') && node.arguments[0]?.type === 'Identifier') current.calls.add(node.arguments[0].name);
        }
        if (current && node.type === 'VariableDeclarator') patternNames(node.id, current.locals);
        if (current && (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') && node.id) current.locals.add(node.id.name);
        if (current && node.type === 'CatchClause') patternNames(node.param, current.locals);
        if (FUNCTION_TYPES.has(node.type)) {
            const own = node.id?.name ?? (node.key?.type === 'Identifier' ? node.key.name : undefined);
            const name = own && hint && own !== hint && node.type !== 'FunctionDeclaration' ? `${hint}:${own}` : own ?? hint ?? '<anonymous>';
            const bind = node.type === 'FunctionDeclaration' ? own : hint ?? own;
            const base = parent ? `${parent}>${name}` : name;
            let key = base;
            for (let n = 2; fns.has(key); n++) key = `${base}#${n}`;
            const fn = {bind, parent, size: cacheSize(node, cacheFn), calls: new Set(), locals: new Set()};
            for (const param of node.params) patternNames(param, fn.locals);
            // A named function expression's own name is visible only inside it.
            if (node.type === 'FunctionExpression' && node.id) fn.locals.add(node.id.name);
            fns.set(key, fn);
            childHint = undefined;
            childParent = key;
            childCurrent = fn;
        } else if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier') {
            childHint = node.id.name;
        } else if (node.type === 'ObjectProperty' && !node.computed && (node.key.type === 'Identifier' || node.key.type === 'StringLiteral')) {
            childHint = node.key.name ?? node.key.value;
        } else if (node.type === 'ExportDefaultDeclaration') {
            childHint = 'default';
        }
        for (const [k, value] of Object.entries(node)) {
            if (AST_SKIP_KEYS.has(k) || !value || typeof value !== 'object') continue;
            for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child.type === 'string') visit(child, childHint, childParent, childCurrent);
        }
    };
    visit(program, undefined, undefined, undefined);
    return fns;
}

// Functions whose keys differ only by #n cannot be told apart. They pass only when HEAD has the same list of sizes in
// the same order (an untouched file part); any other change to them fails, to be checked by hand.
const groupOf = (key) => key.replace(/#\d+(?=>|$)/g, '');

// Rows {function, baseN, headN, result}; a result starting with FAIL is a base cache that HEAD lost or shrank.
function compareMemo(baseFns, headFns) {
    const rows = [];
    // Base key prefix -> HEAD key, for each removed memoized `...Impl` with exactly one caller next to it that HEAD
    // still has. Base keys come parents first, so a nested Impl is looked up under its parent's HEAD key.
    const renames = new Map();
    const headKey = (key) => {
        const from = [...renames.keys()].filter((f) => key === f || key.startsWith(`${f}>`)).sort((x, y) => y.length - x.length)[0];
        return from === undefined ? key : renames.get(from) + key.slice(from.length);
    };
    const unmatchedImpl = new Map();
    const mergedBase = new Set();
    for (const [key, fn] of baseFns) {
        if (fn.size === null || !fn.bind?.endsWith('Impl') || fn.bind === 'Impl' || headFns.has(headKey(key))) continue;
        const callers = [...baseFns].filter(([k, f]) => k !== key && f.parent === fn.parent && f.calls.has(fn.bind) && !f.locals.has(fn.bind) && headFns.has(headKey(k))).map(([k]) => k);
        if (callers.length === 1) {
            renames.set(key, headKey(callers[0]));
            mergedBase.add(callers[0]);
        } else {
            unmatchedImpl.set(key, callers.length ? `FAIL: ${fn.bind} removed and ${callers.join(', ')} all call it; cannot tell which holds its body` : `FAIL: no ${headKey(key)} at HEAD, and no remaining base function next to it calls it`);
        }
    }
    const mergedHead = new Set(renames.values());
    const headGroups = new Map();
    for (const [key, fn] of headFns) headGroups.set(groupOf(key), [...(headGroups.get(groupOf(key)) ?? []), {key, size: fn.size}]);
    const baseGroups = new Map();
    for (const [key, fn] of baseFns) {
        if (fn.size === null) continue;
        if (unmatchedImpl.has(key)) {
            rows.push({function: key, baseN: fn.size, headN: null, result: unmatchedImpl.get(key)});
        } else if (mergedBase.has(key)) {
            rows.push({function: key, baseN: fn.size, headN: headFns.get(headKey(key))?.size ?? null, result: 'merged: the wrapper\'s own base cache; HEAD holds the Impl body here'});
        } else {
            const target = groupOf(headKey(key));
            baseGroups.set(target, [...(baseGroups.get(target) ?? []), {key, size: fn.size}]);
        }
    }
    // Every base function that lands on a HEAD key, memoized or not, in source order. A key that is not unique at the
    // base (or at HEAD) is never compared one to one: an unmemoized namesake could take the memoized one's place.
    const baseByTarget = new Map();
    for (const [key, fn] of baseFns) {
        if (unmatchedImpl.has(key) || mergedBase.has(key)) continue;
        const target = groupOf(headKey(key));
        baseByTarget.set(target, [...(baseByTarget.get(target) ?? []), fn.size]);
    }
    const matched = new Set();
    for (const [target, baseList] of baseGroups) {
        matched.add(target);
        const headList = headGroups.get(target) ?? [];
        const baseAll = baseByTarget.get(target) ?? [];
        if (baseAll.length === 1 && headList.length <= 1) {
            const {key, size: baseN} = baseList[0];
            const headN = headList[0]?.size;
            const label = groupOf(key) === target ? key : `${key} -> ${headList[0]?.key ?? target}`;
            if (headN === undefined) rows.push({function: label, baseN, headN: null, result: `FAIL: no ${target} at HEAD`});
            else if (headN === null) rows.push({function: label, baseN, headN: null, result: `FAIL: ${target} is not memoized at HEAD`});
            else if (headN < baseN) rows.push({function: label, baseN, headN, result: `FAIL: cache shrank from ${baseN} to ${headN}`});
            else rows.push({function: label, baseN, headN, result: headN === baseN ? 'same' : 'larger'});
            continue;
        }
        const headAll = headList.map((e) => e.size);
        const same = baseAll.length === headAll.length && baseAll.every((n, i) => n === headAll[i]);
        const show = (list) => list.map((n) => n ?? '-').join(', ');
        rows.push({function: `${target} (${baseAll.length} functions share this name at base, ${headAll.length} at HEAD)`, baseN: show(baseAll), headN: show(headAll),
            result: same ? 'same, in the same order' : 'FAIL: functions that share this name changed; they cannot be told apart, so check them by hand'});
    }
    for (const [group, list] of headGroups) {
        if (matched.has(group)) continue;
        for (const {key, size} of list) if (size !== null && !mergedHead.has(key)) rows.push({function: key, baseN: null, headN: size, result: 'new at HEAD'});
    }
    return rows;
}

async function memoSizes(base, outPath) {
    const {compile, parse, version} = await loadCompiler();
    const files = [];
    for (const {path, basePath} of memoChangedFiles(base)) {
        let baseCode;
        if (basePath) {
            const r = spawnSync('git', ['show', `${base}:${basePath}`], {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024});
            if (r.status !== 0) throw new Error(`git show ${base}:${basePath} failed: ${r.stderr}`);
            baseCode = compile(r.stdout, basePath);
        }
        const headCode = path ? compile(readFileSync(path, 'utf8'), path) : undefined;
        const baseFns = baseCode === undefined ? new Map() : memoFunctions(baseCode, parse);
        const headFns = headCode === undefined ? new Map() : memoFunctions(headCode, parse);
        const rows = compareMemo(baseFns, headFns);
        // A base file the compiler cannot read gives nothing to compare, so it must not pass as "no cache lost".
        if (basePath && baseCode === undefined) rows.unshift({function: '(file)', head: null, baseN: null, headN: null, result: 'FAIL: the base version does not compile, so nothing can be compared'});
        const note = [path && headCode === undefined ? 'HEAD does not compile' : null, !path ? 'gone at HEAD' : null, !basePath ? 'new at HEAD' : null].filter(Boolean).join('; ');
        files.push({path, basePath, note, rows});
    }
    const failures = files.flatMap((f) => f.rows.filter((r) => r.result.startsWith('FAIL')).map((r) => ({file: f.path ?? f.basePath, ...r})));
    const result = {base, head: spawnSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).stdout.trim(), compiler: `oxc-transform-react ${version}`, ok: failures.length === 0, failures, files};
    writeFileSync(outPath, JSON.stringify(result, null, 1));
    const cell = (v) => (v === null || v === undefined ? '-' : String(v).replaceAll('|', '\\|'));
    const md = [`### Memo cache sizes: ${result.ok ? 'pass' : `FAIL (${failures.length})`}`, '',
        `Compiler: ${result.compiler}, from HEAD's node_modules, for both versions. Base ${base}. ${files.length} changed .ts/.tsx file(s).`, ''];
    if (files.length) {
        md.push('| File | Function (base -> HEAD) | Base N | HEAD N | Result |', '|---|---|---|---|---|');
        for (const f of files) {
            const file = f.path && f.basePath && f.path !== f.basePath ? `${f.basePath} -> ${f.path}` : f.path ?? f.basePath;
            if (!f.rows.length) md.push(`| ${cell(file)} | (no memoized function) | - | - | ${cell(f.note || 'nothing to compare')} |`);
            for (const r of f.rows) md.push(`| ${cell(file)} | ${cell(r.function)} | ${cell(r.baseN)} | ${cell(r.headN)} | ${cell(r.result)}${f.note ? ` (${cell(f.note)})` : ''} |`);
        }
    }
    const text = `${md.join('\n')}\n`;
    process.stdout.write(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
    for (const f of failures) console.error(`${f.file}: ${f.function}: ${f.result}`);
    return result.ok;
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
    } else if (cmd === 'memo-sizes' && rest.length === 2 && /^[0-9a-f]{40}$/.test(rest[0])) {
        process.exitCode = (await memoSizes(rest[0], rest[1])) ? 0 : 1;
    } else {
        throw new Error('usage: targets|fullrun|ghactions|counts|result|memo-sizes');
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
