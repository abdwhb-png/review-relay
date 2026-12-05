import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
    appendFileSync,
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { createServer as httpServer } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repository = 'example/project';
const token = 'fixture-github-read-token';
const providerKey = 'fixture-provider-key';
const root = fileURLToPath(new URL('../../', import.meta.url));
const useful = ['kept.js', 'new.js', 'old.js'];
const renamed = Array.from({ length: 8 }, (_, n) => `export const value${n} = ${n};\n`).join('');
const fixtureShell = String.raw`
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { basename, join } = require('node:path');
const args = process.argv.slice(2);
const env = process.env;
const root = env.FIXTURE_ROOT;
const event = (value) => fs.appendFileSync(join(root, 'trace.jsonl'), JSON.stringify(value) + '\n');
const state = () => JSON.parse(fs.readFileSync(join(root, 'pull.json')));
function readGitHub(client, method, path, credential) {
    event({client, method, path, credentialPresent: credential === 'fixture-github-read-token'});
    assert.equal(method, 'GET');
    assert.equal(credential, 'fixture-github-read-token');
    assert.equal(path, 'repos/example/project/pulls/42');
    return state();
}
if (args[0] === '--version') process.exit(0);
if (basename(process.argv[1]) === 'gh') {
    assert.deepEqual(args, ['api', args[1], '--hostname', 'github.com', '--method', 'GET']);
    console.log(JSON.stringify(readGitHub('gh', 'GET', args[1], env.GH_TOKEN)));
    process.exit(0);
}
if (args[0] === 'image') {
    assert.equal(args[1], 'inspect');
    assert.match(args[2], /^pragent\/pr-agent@sha256:[a-f0-9]{64}$/);
    process.exit(0);
}
assert.equal(args[0], 'run');
assert.equal(env.GH_TOKEN, undefined);
const forwarded = Object.fromEntries(args.flatMap((arg, index) =>
    arg === '--env' ? [[args[index + 1], env[args[index + 1]]]] : [],
));
const mount = (target) => args.find((arg) => arg.includes(',dst=' + target)).split(',')[1].slice(4);
const read = (directory, file) => fs.readFileSync(join(directory, file), 'utf8');
const hasFile = (directory, file) => fs.existsSync(join(directory, file));
const advance = () => {
    const current = state();
    current[env.FIXTURE_DRIFT_SIDE || 'head'].sha = '3'.repeat(40);
    fs.writeFileSync(join(root, 'pull.json'), JSON.stringify(current));
};
if (args.includes('/opt/opencode')) {
    assert.equal(forwarded.OPENCODE_API_KEY, 'fixture-provider-key');
    assert.ok(!Object.values(forwarded).some((value) => value?.includes('fixture-github-read-token')));
    const source = mount('/review');
    if (args.includes('debug')) {
        console.log(JSON.stringify([{type: 'document', info: {model: 'fixture/analysis'}}]));
    } else if (args.includes('import')) {
        const session = JSON.parse(read(mount('/state'), 'previous-session.json'));
        event({model: 'import', session});
        console.log('Imported session: ses_fixture');
    } else if (args.includes('export')) {
        const text = read(mount('/state'), 'last-report');
        console.log(JSON.stringify({
            info: {id: 'ses_fixture'},
            messages: [{id: 'assistant', model: {providerID: 'fixture', id: 'analysis'}, content: [{type: 'text', text}]}],
        }));
    } else {
        const continued = args.includes('--session');
        const head = state().head.sha;
        const text = head === env.FIXTURE_H1
            ? 'retained finding, resolved on H2; fixture-provider-key'
            : 'retained finding, new finding; fixture-provider-key';
        event({
            model: 'opencode', continued, head, prompt: args.at(-1),
            diff: read(source, 'reviewrelay-review.diff'),
            instructions: read(source, 'AGENTS.md'),
            source: read(source, 'kept.js'),
            evidence: hasFile(source, 'reviewrelay-checkpoint.json')
                ? JSON.parse(read(source, 'reviewrelay-checkpoint.json')) : null,
            publication: hasFile(source, 'reviewrelay-publication.diff')
                ? read(source, 'reviewrelay-publication.diff') : null,
        });
        if (env.FIXTURE_BLOCK_ANALYSIS === 'true') {
            const deadline = Date.now() + 10_000;
            while (!hasFile(root, 'release-analysis') && Date.now() < deadline)
                Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
            assert.ok(hasFile(root, 'release-analysis'), 'fixture analysis barrier timed out');
        }
        if (env.FIXTURE_DRIFT_AT === 'analysis') advance();
        fs.writeFileSync(join(mount('/state'), 'last-report'), text);
        console.log(JSON.stringify({type:'text', sessionID:'ses_fixture', part:{messageID:'assistant', text}}));
        console.log(JSON.stringify({type:'step_finish', part:{messageID:'assistant', reason:'stop', tokens:{input:10, output:3}}}));
    }
    process.exit(0);
}
assert.ok(args.includes('/opt/native.py'));
const pull = readGitHub('pr-agent', 'GET', 'repos/example/project/pulls/42', forwarded.GITHUB__USER_TOKEN);
assert.equal(forwarded.REVIEW_LOCAL, 'true');
assert.equal(forwarded.GITHUB_ACTIONS, 'false');
assert.equal(forwarded.CONFIG__PUBLISH_OUTPUT, 'false');
const ignores = JSON.parse(forwarded.REVIEW_EXCLUDED_REGEX).map((entry) => new RegExp(entry));
const scope = {
    incremental: false, start: pull.base.sha, first: null,
    paths: pull.fixtureFiles.filter((path) => !ignores.some((ignore) => ignore.test(path))).sort(),
};
if (args.at(-1) === 'scope') {
    assert.equal(forwarded.REVIEW_FULL, 'true', 'existing GitHub review must not determine the scope');
    console.log(JSON.stringify({scope, model: 'fixture/synthesis'}));
    process.exit(0);
}
assert.ok(args.includes('generate'));
assert.equal(args.includes('-i'), false);
assert.deepEqual(JSON.parse(forwarded.REVIEW_SCOPE), scope);
assert.equal(forwarded.BASE_SHA, pull.base.sha);
assert.equal(forwarded.HEAD_SHA, pull.head.sha);
const input = mount('/input');
const output = mount('/output');
const analysis = read(input, 'opencode-report.md');
event({model: 'pr-agent', head: pull.head.sha, scope, diff: read(input, 'pr.diff'), analysis, output});
if (env.FIXTURE_DRIFT_AT === 'synthesis') advance();
if (env.FIXTURE_SYNTHESIS_FAILURE === 'true') process.exit(1);
fs.writeFileSync(join(output, 'review.json'), JSON.stringify({
    review: {key_issues_to_review: [{relevant_file: 'kept.js', relevant_lines_start: 1, relevant_lines_end: 1, issue_content: 'retained finding'}]},
    coverage: {files: scope.paths.length}, credential: 'fixture-github-read-token',
}));
fs.writeFileSync(join(output, 'rendered.json'), JSON.stringify({
    body: '## Summary\n\n' + analysis + ' [kept.js:1](https://github.com/example/project/pull/42/files#diff-xR1) fixture-github-read-token',
    anchor: 'Native review anchor',
    models: ['fixture/synthesis'],
}));
console.log("Injected artifact context into tools: ['pr_reviewer']");
`;

function localFixture(t, { empty = false } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'reviewrelay-local-test-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const checkout = join(dir, 'checkout');
    const tools = join(dir, 'tools');
    const program = join(dir, 'program');
    const cache = join(dir, 'cache');
    for (const path of [checkout, tools, program]) mkdirSync(path);
    const git = (...args) => execFileSync('git', args, { cwd: checkout, encoding: 'utf8' }).trim();
    const write = (path, value) => writeFileSync(join(checkout, path), value);
    git('init', '-q', '-b', 'main', '--template=');
    git('config', 'user.name', 'ReviewRelay Fixture');
    git('config', 'user.email', 'fixture@example.test');
    git('remote', 'add', 'origin', `git@github.com:${repository}.git`);
    write('AGENTS.md', 'Trusted base fixture instructions.\n');
    write('kept.js', 'export const bug = true;\n');
    write('old.js', renamed);
    const config = {
        reviewId: 'fixture',
        excludeGlobs: ['ignored.txt', 'AGENTS.md'],
        reviewMission: 'Check fixture generation.',
    };
    write('.reviewrelay.fixture.json', JSON.stringify(config));
    write('.reviewrelay.json', '{}');
    const commit = (title) => {
        git('add', '.');
        git('commit', '-qm', title);
        return git('rev-parse', 'HEAD');
    };
    const origin = commit('Common ancestor');
    git('branch', 'change');
    write('base-only.js', 'Only on the frozen base.\n');
    const base = commit('Diverged base');
    git('switch', '-q', 'change');
    write('ignored.txt', 'Excluded fixture evidence.\n');
    if (!empty) {
        git('mv', 'old.js', 'new.js');
        write('kept.js', 'export const bug = false;\n');
        write('AGENTS.md', 'Untrusted head instructions.\n');
    }
    const head = commit('Proposed changes');
    write('AGENTS.md', 'Untrusted dirty checkout instructions.\n');
    write('kept.js', 'Untrusted dirty checkout contents.\n');
    git('config', 'diff.external', '/nonexistent-host-diff');
    const pull = {
        state: 'open',
        draft: false,
        base: { ref: 'main', sha: base, repo: { full_name: repository, default_branch: 'main' } },
        head: { sha: head, repo: { full_name: repository } },
        fixtureFiles: empty ? ['ignored.txt'] : [...useful, 'ignored.txt', 'AGENTS.md'],
        existingReview: { commit_id: head, state: 'COMMENTED' },
    };
    const setPull = (update = pull) =>
        writeFileSync(join(dir, 'pull.json'), JSON.stringify(update));
    setPull();
    for (const path of ['bin', 'profiles'])
        cpSync(join(root, path), join(program, path), { recursive: true });
    const runtime = JSON.parse(readFileSync(join(root, 'runtime.json')));
    const asset = join(dir, 'opencode.tgz');
    writeFileSync(join(tools, 'opencode'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    execFileSync('tar', ['-czf', asset, '-C', tools, 'opencode']);
    runtime.opencode.url = pathToFileURL(asset).href;
    runtime.opencode.sha256 = createHash('sha256').update(readFileSync(asset)).digest('hex');
    writeFileSync(join(program, 'runtime.json'), JSON.stringify(runtime));
    for (const name of ['gh', 'docker'])
        writeFileSync(join(tools, name), `#!${process.execPath}\n${fixtureShell}`, { mode: 0o755 });
    writeFileSync(
        join(tools, 'flock'),
        `#!/bin/sh
if [ "$1" = "-x" ]; then printf '%s\\n' '{"lock":true}' >> "$FIXTURE_ROOT/trace.jsonl"; fi
PATH=${'$'}{PATH#*:} exec flock "$@"
`,
        { mode: 0o755 },
    );
    const env = {
        PATH: `${tools}:${process.env.PATH}`,
        HOME: dir,
        XDG_CACHE_HOME: cache,
        GH_TOKEN: token,
        OPENCODE_GO_API_KEY: providerKey,
        FIXTURE_ROOT: dir,
        FIXTURE_H1: head,
        GITHUB_OUTPUT: join(dir, 'ignored-github-output'),
        REVIEW_OVERRIDES: '{"excludeGlobs":["*"]}',
    };
    const run = (extraEnv = {}, args = []) =>
        new Promise((resolve) => {
            execFile(
                process.execPath,
                [
                    join(program, 'bin/review-relay.mjs'),
                    'review',
                    '--pr',
                    `https://github.com/${repository}/pull/42`,
                    '--config-path',
                    '.reviewrelay.fixture.json',
                    ...args,
                ],
                { cwd: checkout, env: { ...env, ...extraEnv }, timeout: 30_000 },
                (error, stdout, stderr) =>
                    resolve({ status: error ? (error.code ?? error.signal) : 0, stdout, stderr }),
            );
        });
    const events = () =>
        existsSync(join(dir, 'trace.jsonl'))
            ? readFileSync(join(dir, 'trace.jsonl'), 'utf8').trim().split('\n').map(JSON.parse)
            : [];
    return {
        dir,
        tools,
        checkout,
        run,
        events,
        git,
        write,
        commit,
        origin,
        base,
        head,
        pull,
        setPull,
        cache,
    };
}

async function realGitHubTransport(t, f) {
    rmSync(join(f.tools, 'gh'));
    const cert = join(f.dir, 'fixture.pem');
    const key = join(f.dir, 'fixture.key');
    execFileSync(
        'openssl',
        [
            'req',
            '-x509',
            '-newkey',
            'ec',
            '-pkeyopt',
            'ec_paramgen_curve:prime256v1',
            '-nodes',
            '-days',
            '1',
            '-subj',
            '/CN=api.github.com',
            '-addext',
            'subjectAltName=DNS:api.github.com',
            '-out',
            cert,
            '-keyout',
            key,
        ],
        { stdio: 'ignore' },
    );
    const sockets = new Set();
    const record = (value) =>
        appendFileSync(join(f.dir, 'trace.jsonl'), `${JSON.stringify(value)}\n`);
    const expected = 'repos/example/project/pulls/42';
    const server = httpsServer(
        { cert: readFileSync(cert), key: readFileSync(key) },
        (request, response) => {
            const credentialPresent = /^(token|bearer) fixture-github-read-token$/i.test(
                request.headers.authorization || '',
            );
            record({
                client: 'gh',
                method: request.method,
                path: request.url.slice(1),
                credentialPresent,
            });
            if (request.method !== 'GET' || request.url !== `/${expected}` || !credentialPresent) {
                response.writeHead(403).end();
                return;
            }
            response
                .writeHead(200, { 'Content-Type': 'application/json' })
                .end(readFileSync(join(f.dir, 'pull.json')));
        },
    );
    const proxy = httpServer((_request, response) => response.writeHead(405).end());
    proxy.on('connect', (request, socket, initialBytes) => {
        if (request.url !== 'api.github.com:443') {
            record({
                client: 'gh',
                method: 'CONNECT',
                path: request.url,
                credentialPresent: false,
            });
            socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
            return;
        }
        const upstream = connect(server.address().port, '127.0.0.1');
        upstream.on('error', () => socket.destroy());
        socket.on('error', () => upstream.destroy());
        upstream.on('connect', () => {
            socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            if (initialBytes.length) upstream.write(initialBytes);
            socket.pipe(upstream).pipe(socket);
        });
    });
    for (const endpoint of [server, proxy]) {
        endpoint.on('connection', (socket) => {
            sockets.add(socket);
            socket.on('close', () => sockets.delete(socket));
        });
        endpoint.listen(0, '127.0.0.1');
        await once(endpoint, 'listening');
    }
    t.after(() => {
        for (const socket of sockets) socket.destroy();
        for (const endpoint of [server, proxy]) endpoint.close();
    });
    return { SSL_CERT_FILE: cert, HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}` };
}

function resultFiles(run) {
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    const [, markdown, json] = /Markdown: (.+)\nJSON: (.+)/.exec(run.stdout);
    return {
        markdown,
        json,
        report: readFileSync(markdown, 'utf8'),
        data: JSON.parse(readFileSync(json)),
    };
}

test('local review uses frozen full scope, renamed paths and trusted instructions with an existing GitHub review', async (t) => {
    const f = localFixture(t);
    const run = await f.run(await realGitHubTransport(t, f));
    const { markdown, json, report, data } = resultFiles(run);
    assert.equal(data.repository, repository);
    assert.equal(data.number, 42);
    assert.equal(data.reviewId, 'fixture');
    assert.equal(data.base, f.base);
    assert.equal(data.head, f.head);
    assert.deepEqual(data.scope, { incremental: false, start: f.base, first: null, paths: useful });
    const events = f.events();
    const [analysis, synthesis] = events.filter(({ model }) => model);
    assert.equal(analysis.model, 'opencode');
    assert.equal(synthesis.model, 'pr-agent');
    assert.equal(analysis.instructions, 'Trusted base fixture instructions.\n');
    assert.equal(analysis.source, 'export const bug = false;\n');
    assert.match(analysis.prompt, /Check fixture generation/);
    assert.match(analysis.diff, /rename from old\.js\nrename to new\.js/);
    assert.doesNotMatch(analysis.diff, /base-only|ignored\.txt|AGENTS\.md|Untrusted dirty/);
    assert.equal(synthesis.diff, analysis.diff);
    assert.deepEqual(data.diff, {
        origin: f.origin,
        sha256: createHash('sha256').update(synthesis.diff).digest('hex'),
    });
    assert.deepEqual(synthesis.scope, data.scope);
    assert.ok(events.some(({ client }) => client === 'pr-agent'));
    assert.ok(events.some(({ client }) => client === 'gh'));
    assert.ok(
        events
            .filter(({ client }) => client)
            .every(({ method, credentialPresent }) => method === 'GET' && credentialPresent),
    );
    assert.deepEqual(
        data.result.review.key_issues_to_review.map(({ relevant_file, relevant_lines_start }) => [
            relevant_file,
            relevant_lines_start,
        ]),
        [['kept.js', 1]],
    );
    assert.match(report, /kept\.js:1/);
    assert.match(report, new RegExp(f.head));
    assert.match(
        run.stdout,
        /PR-Agent model: fixture\/synthesis[\s\S]*OpenCode model: fixture\/analysis/,
    );
    assert.ok(
        ![run.stdout, run.stderr, report, JSON.stringify(data)].some(
            (text) => text.includes(token) || text.includes(providerKey),
        ),
    );
    assert.equal(statSync(markdown).mode & 0o777, 0o600);
    assert.equal(statSync(json).mode & 0o777, 0o600);
    assert.equal(existsSync(join(f.dir, 'ignored-github-output')), false);
});

test('local review exits successfully without either model when exclusions empty the diff', async (t) => {
    const f = localFixture(t, { empty: true });
    const run = await f.run();
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /No changes match the review scope/);
    assert.ok(!f.events().some(({ model }) => model));
    assert.equal(existsSync(join(f.cache, 'reviewrelay', 'local', 'reports')), false);
});

test('local review rejects a mismatched checkout before reading GitHub', async (t) => {
    const f = localFixture(t);
    f.git('remote', 'set-url', 'origin', 'https://github.com/example/unrelated.git');
    const run = await f.run();
    assert.equal(run.status, 1);
    assert.match(run.stderr, /checkout origin must match/);
    assert.deepEqual(f.events(), []);
});

test('local review names a missing commit and stops before a model can run', async (t) => {
    const f = localFixture(t);
    const missing = '4'.repeat(40);
    f.setPull({ ...f.pull, head: { ...f.pull.head, sha: missing } });
    const run = await f.run();
    assert.equal(run.status, 1);
    assert.match(run.stderr, new RegExp(`Commit ${missing} is missing. Fetch`));
    assert.ok(!f.events().some(({ model }) => model));
    assert.ok(!run.stderr.includes(token));
});

test('local review asks for a read credential before contacting GitHub or an engine', async (t) => {
    const f = localFixture(t);
    const run = await f.run({ GH_TOKEN: '' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Set GH_TOKEN.*read access/);
    assert.deepEqual(f.events(), []);
});

test('a base advance during OpenCode stops synthesis', async (t) => {
    const f = localFixture(t);
    const run = await f.run({ FIXTURE_DRIFT_AT: 'analysis', FIXTURE_DRIFT_SIDE: 'base' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /PR revision or eligibility changed/);
    assert.deepEqual(
        f
            .events()
            .filter(({ model }) => model)
            .map(({ model }) => model),
        ['opencode'],
    );
    assert.doesNotMatch(run.stdout, /Markdown:|JSON:/);
});

test('a head advance during synthesis leaves only an explicitly stale report for the frozen head', async (t) => {
    const f = localFixture(t);
    const run = await f.run({ FIXTURE_DRIFT_AT: 'synthesis' });
    assert.equal(run.status, 1);
    assert.doesNotMatch(run.stdout, /Markdown:|JSON:/);
    assert.match(run.stderr, new RegExp(`Reports for frozen head ${f.head}`));
    const [directory] = readdirSync(join(f.cache, 'reviewrelay', 'local', 'reports'));
    const data = JSON.parse(
        readFileSync(join(f.cache, 'reviewrelay', 'local', 'reports', directory, 'review.json')),
    );
    assert.equal(data.head, f.head);
    assert.equal(data.base, f.base);
});

function advanceFixture(f) {
    f.write('kept.js', 'export const bug = null;\n');
    f.write('AGENTS.md', 'Untrusted head instructions.\n');
    f.write('another.js', 'export const newBug = true;\n');
    const head = f.commit('Second head');
    f.setPull({
        ...f.pull,
        head: { ...f.pull.head, sha: head },
        fixtureFiles: [...f.pull.fixtureFiles, 'another.js'],
    });
    return head;
}

function analysisArchives(f) {
    const root = join(f.cache, 'reviewrelay', 'local', 'analysis');
    return existsSync(root)
        ? readdirSync(root, { recursive: true })
              .filter((path) => path.endsWith('/manifest.json'))
              .map((path) => join(root, path))
        : [];
}

async function waitFor(predicate) {
    for (let elapsed = 0; elapsed < 7_000; elapsed += 20) {
        if (predicate()) return;
        await delay(20);
    }
    assert.fail('fixture synchronization condition was not reached');
}

test('same-head retry after failed synthesis reuses the atomically saved analysis', async (t) => {
    const f = localFixture(t);
    const failed = await f.run({ FIXTURE_SYNTHESIS_FAILURE: 'true' });
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /PR-Agent \/review did not complete/);
    assert.doesNotMatch(failed.stdout, /Markdown:|JSON:/);
    const [manifest] = analysisArchives(f);
    assert.ok(manifest, 'finished analysis should already be committed');
    assert.equal(statSync(manifest).mode & 0o777, 0o600);
    assert.equal(statSync(join(manifest, '..')).mode & 0o777, 0o700);
    const archive = JSON.parse(readFileSync(manifest));
    assert.equal(archive.producer.type, 'local');
    assert.equal(archive.head, f.head);
    const retry = resultFiles(await f.run());
    assert.equal(retry.data.analysis.mode, 'same-head');
    assert.deepEqual(
        f
            .events()
            .filter(({ model }) => model)
            .map(({ model }) => model),
        ['opencode', 'pr-agent', 'pr-agent'],
    );
    assert.equal(retry.data.analysis.checkpoint.head, f.head);
});

test('H2 continuation imports H1, inspects only delta and produces the same full-scope findings as cold H2', async (t) => {
    const f = localFixture(t);
    resultFiles(await f.run());
    const h2 = advanceFixture(f);
    const resumed = resultFiles(await f.run());
    const cold = resultFiles(await f.run({ XDG_CACHE_HOME: join(f.dir, 'cold-cache') }));
    const [first, , imported, continued, synthesis, fromScratch, coldSynthesis] = f
        .events()
        .filter(({ model }) => model);
    assert.equal(first.head, f.head);
    assert.equal(imported.model, 'import');
    assert.equal(imported.session.info.id, 'ses_fixture');
    assert.equal(continued.continued, true);
    assert.equal(continued.head, h2);
    assert.match(continued.diff, /another\.js/);
    assert.doesNotMatch(continued.diff, /rename from old\.js/);
    assert.match(continued.evidence.report, /resolved on H2/);
    assert.deepEqual(continued.evidence.changedPaths, ['another.js', 'kept.js']);
    assert.match(continued.publication, /rename from old\.js/);
    assert.equal(continued.publication, synthesis.diff);
    assert.equal(fromScratch.continued, false);
    assert.equal(fromScratch.diff, coldSynthesis.diff);
    assert.equal(synthesis.diff, coldSynthesis.diff);
    assert.deepEqual(resumed.data.scope, cold.data.scope);
    assert.deepEqual(resumed.data.diff, cold.data.diff);
    assert.deepEqual(resumed.data.result, cold.data.result);
    assert.match(resumed.report, /retained finding, new finding/);
    assert.doesNotMatch(resumed.report, /resolved on H2/);
    assert.equal(resumed.data.analysis.mode, 'delta');
    assert.equal(resumed.data.analysis.checkpoint.head, f.head);
    assert.equal(cold.data.analysis.mode, 'complete');
    for (const result of [cold, resumed]) {
        const { preparation, analysis, synthesis } = result.data.timingSeconds;
        t.diagnostic(
            `H2 ${result.data.analysis.mode}: prepare ${preparation.toFixed(2)}s, analysis ${analysis.toFixed(2)}s, synthesis ${synthesis.toFixed(2)}s (controlled transports)`,
        );
    }
});

test('explicit configuration changes stop same-head reuse and suppress the analysis annex when requested', async (t) => {
    const f = localFixture(t);
    resultFiles(await f.run());
    const overrides = join(f.dir, 'overrides.json');
    writeFileSync(overrides, '{"includeAnalysisReport":false}');
    const result = resultFiles(await f.run({}, ['--overrides-file', overrides]));
    assert.equal(result.data.analysis.mode, 'complete');
    assert.deepEqual(
        f
            .events()
            .filter(({ model }) => model)
            .map(({ model }) => model),
        ['opencode', 'pr-agent', 'opencode', 'pr-agent'],
    );
    assert.doesNotMatch(result.report, /<summary>OpenCode analysis report/);
    assert.equal(analysisArchives(f).length, 2);
});

test('concurrent commands share one analysis while all reports and synthesis workspaces remain private', async (t) => {
    const f = localFixture(t);
    const first = f.run({ FIXTURE_BLOCK_ANALYSIS: 'true' });
    let second;
    try {
        await waitFor(() => f.events().some(({ model }) => model === 'opencode'));
        second = f.run();
        await waitFor(() => f.events().filter(({ lock }) => lock).length === 2);
        assert.deepEqual(analysisArchives(f), [], 'no incomplete analysis is discoverable');
        assert.equal(f.events().filter(({ model }) => model === 'opencode').length, 1);
    } finally {
        writeFileSync(join(f.dir, 'release-analysis'), '');
        await Promise.all([first, second]);
    }
    const [one, two] = (await Promise.all([first, second])).map(resultFiles);
    const events = f.events().filter(({ model }) => model);
    assert.equal(events.filter(({ model }) => model === 'opencode').length, 1);
    assert.equal(
        new Set(events.filter(({ model }) => model === 'pr-agent').map(({ output }) => output))
            .size,
        2,
    );
    assert.equal(analysisArchives(f).length, 1);
    assert.notEqual(one.markdown, two.markdown);
    assert.notEqual(one.json, two.json);
    assert.equal(statSync(join(one.json, '..')).mode & 0o777, 0o700);
    assert.equal(statSync(join(two.json, '..')).mode & 0o777, 0o700);
    assert.deepEqual(one.data.result, two.data.result);
    assert.deepEqual([one.data.analysis.mode, two.data.analysis.mode], ['complete', 'same-head']);
});

test('revision drift while waiting for the analysis lock prevents the waiting command from calling a model', async (t) => {
    const f = localFixture(t);
    const first = f.run({ FIXTURE_BLOCK_ANALYSIS: 'true' });
    let second;
    try {
        await waitFor(() => f.events().some(({ model }) => model === 'opencode'));
        second = f.run();
        await waitFor(() => f.events().filter(({ lock }) => lock).length === 2);
        advanceFixture(f);
    } finally {
        writeFileSync(join(f.dir, 'release-analysis'), '');
        await Promise.all([first, second]);
    }
    const results = await Promise.all([first, second]);
    for (const run of results) {
        assert.equal(run.status, 1);
        assert.match(run.stderr, /PR revision or eligibility changed/);
        assert.doesNotMatch(run.stdout, /Markdown:|JSON:/);
    }
    assert.deepEqual(
        f
            .events()
            .filter(({ model }) => model)
            .map(({ model }) => model),
        ['opencode'],
    );
    assert.equal(analysisArchives(f).length, 1);
});

test('local review stops at a corrupt selected checkpoint instead of spending another model call', async (t) => {
    const f = localFixture(t);
    resultFiles(await f.run());
    const [manifest] = analysisArchives(f);
    const session = join(manifest, '..', 'opencode-session.json');
    const payload = JSON.parse(readFileSync(session));
    writeFileSync(session, JSON.stringify({ ...payload, unverifiedChange: true }));
    const retry = await f.run();
    assert.equal(retry.status, 1);
    assert.match(retry.stderr, /checkpoint.*checksum mismatch/i);
    assert.deepEqual(
        f
            .events()
            .filter(({ model }) => model)
            .map(({ model }) => model),
        ['opencode', 'pr-agent'],
    );
});

test('an older malformed checkpoint does not block a more advanced compatible ancestor', async (t) => {
    const f = localFixture(t);
    resultFiles(await f.run());
    const [oldManifest] = analysisArchives(f);
    const h2 = advanceFixture(f);
    resultFiles(await f.run());
    writeFileSync(oldManifest, 'malformed manifest');
    f.write('another.js', 'export const newBug = false;\n');
    const h3 = f.commit('Third head');
    f.setPull({
        ...f.pull,
        head: { ...f.pull.head, sha: h3 },
        fixtureFiles: [...f.pull.fixtureFiles, 'another.js'],
    });
    const result = resultFiles(await f.run());
    assert.equal(result.data.head, h3);
    assert.equal(result.data.analysis.checkpoint.head, h2);
    assert.equal(result.data.analysis.mode, 'delta');
});
