#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { performance } from 'node:perf_hooks';
import { api } from './github-actions.mjs';
import { prepareRuntime } from './install-runtime.mjs';
import { loadConfiguration } from './configuration.mjs';
import { reviewLocally } from './pr-review.mjs';

const usage =
    'Usage: review-relay review --pr <GitHub PR URL> [--config-path <path>] [--overrides-file <json>]';
const pullURL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9][0-9]*)\/?$/;
const githubRemote =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i;
const commit = /^[a-f0-9]{40}$/;

function git(args, message) {
    const result = spawnSync('git', args, { encoding: 'utf8' });
    if (result.error || result.status !== 0) throw new Error(message);
    return result.stdout.trimEnd();
}

function prepareCheckout(repository) {
    const remote = git(
        ['config', '--local', '--get', 'remote.origin.url'],
        'Run in a GitHub checkout with an origin remote.',
    );
    if (githubRemote.exec(remote)?.[1].toLowerCase() !== repository.toLowerCase())
        throw new Error('The checkout origin must match the GitHub pull request repository.');
    return git(
        ['rev-parse', '--path-format=absolute', '--git-path', 'objects'],
        'Cannot find the checkout Git objects.',
    );
}

async function main(args) {
    const started = performance.now();
    const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
            help: { type: 'boolean', short: 'h' },
            pr: { type: 'string' },
            'config-path': { type: 'string' },
            'overrides-file': { type: 'string' },
        },
    });
    if (values.help) {
        console.log(usage);
        return;
    }
    const [, slug, number] = pullURL.exec(values.pr ?? '') ?? [];
    if (
        positionals.length !== 1 ||
        positionals[0] !== 'review' ||
        !slug ||
        !Number.isSafeInteger(Number(number))
    )
        throw new Error(usage);
    if (!process.env.GH_TOKEN?.trim())
        throw new Error(
            'Set GH_TOKEN to a GitHub token with read access to repository contents and pull requests.',
        );
    const overrides = values['overrides-file']
        ? readFileSync(resolve(values['overrides-file']), 'utf8')
        : '{}';
    const cwd = process.cwd();
    for (const name of Object.keys(process.env)) {
        if (
            /^(?:GIT_|GITHUB_|RUNNER_|REVIEW_(?!PROVIDER_ENV$)|REVIEWRELAY_FALLBACK_ENABLED$|FALLBACK_ENABLED$)/.test(
                name,
            )
        )
            delete process.env[name];
    }
    Object.assign(process.env, {
        GH_HOST: 'github.com',
        GH_PROMPT_DISABLED: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_ATTR_NOSYSTEM: '1',
        GIT_NO_REPLACE_OBJECTS: '1',
        PR_REVIEW_EXCLUDE_GLOBS: '',
        PR_NUMBER: number,
        REVIEW_CONFIG_PATH: values['config-path'] ?? '.reviewrelay.json',
        REVIEW_OVERRIDES: overrides,
        MANUAL: 'true',
    });
    for (const command of ['git', 'gh', 'python3', 'docker', 'curl', 'tar', 'flock']) {
        if (spawnSync(command, ['--version'], { stdio: 'ignore' }).status !== 0)
            throw new Error(`Required local tool is unavailable: ${command}.`);
    }
    const objects = prepareCheckout(slug);
    if (/\r|\n/.test(objects) || !existsSync(objects))
        throw new Error('Unsupported Git object directory.');
    const readPull = () => {
        try {
            return api(`repos/${slug}/pulls/${number}`, [
                '--hostname',
                'github.com',
                '--method',
                'GET',
            ]);
        } catch (error) {
            throw new Error(
                'Unable to read the GitHub pull request. Check the URL, network and GH_TOKEN permissions.',
                { cause: error },
            );
        }
    };
    const pull = readPull();
    const repository = pull.base?.repo?.full_name;
    const base = pull.base?.sha;
    const head = pull.head?.sha;
    if (
        repository?.toLowerCase() !== slug.toLowerCase() ||
        !commit.test(base) ||
        !commit.test(head)
    )
        throw new Error('GitHub returned an unexpected repository or revision.');
    Object.assign(process.env, {
        GITHUB_REPOSITORY: repository,
        BASE_SHA: base,
        HEAD_SHA: head,
        REVIEW_DEFAULT_BRANCH: pull.base.repo.default_branch ?? 'main',
    });
    const state = mkdtempSync(join(tmpdir(), 'reviewrelay-local-'));
    const checkout = join(state, 'checkout');
    const cache = resolve(
        process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
        'reviewrelay',
        'local',
    );
    try {
        mkdirSync(checkout);
        process.chdir(checkout);
        git(
            ['init', '--quiet', '--template='],
            'Cannot initialize the isolated review repository.',
        );
        writeFileSync(join(checkout, '.git/objects/info/alternates'), `${objects}\n`, {
            mode: 0o600,
        });
        for (const revision of [base, head])
            git(
                ['cat-file', '-e', `${revision}^{commit}`],
                `Commit ${revision} is missing. Fetch the PR and its base into the checkout.`,
            );
        git(
            ['merge-base', base, head],
            'The base and head have no local merge base. Fetch more of their history.',
        );
        const config = loadConfiguration();
        const eligible = (current) =>
            current.base?.repo?.full_name === repository &&
            current.state === 'open' &&
            (current.draft === false || (current.draft === true && config.manualDraftReview)) &&
            config.baseBranches.includes(current.base.ref);
        if (!eligible(pull))
            throw new Error('The PR is not open and eligible under this review stream.');
        const assertCurrent = () => {
            const current = readPull();
            if (!eligible(current) || current.base.sha !== base || current.head?.sha !== head)
                throw new Error(
                    `PR revision or eligibility changed since freezing base ${base}, head ${head}.`,
                );
        };
        process.chdir(cwd);
        Object.assign(process.env, prepareRuntime('analyze'));
        process.chdir(checkout);
        await reviewLocally({ config, cache, work: state, assertCurrent, started });
    } finally {
        process.chdir(cwd);
        rmSync(state, { recursive: true, force: true });
    }
}

try {
    await main(process.argv.slice(2));
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
