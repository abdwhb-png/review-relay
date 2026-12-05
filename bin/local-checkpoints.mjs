import { spawnSync } from 'node:child_process';
import {
    closeSync,
    constants,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    openSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
    archiveIdentity,
    digest,
    matchesArchiveIdentity,
    readManifest,
    writeManifest,
} from './artifacts.mjs';

const keyPattern = /^([a-f0-9]{40})-[a-f0-9]{64}$/;

function privateDirectory(path) {
    mkdirSync(path, { recursive: true, mode: 0o700 });
    const directory = lstatSync(path);
    if (
        !directory.isDirectory() ||
        directory.uid !== process.getuid() ||
        (directory.mode & 0o077) !== 0
    )
        throw new Error(`ReviewRelay requires a user-owned private cache directory: ${path}`);
    return path;
}

export function localReportsDirectory(root) {
    privateDirectory(root);
    return mkdtempSync(join(privateDirectory(join(root, 'reports')), 'review-'));
}

export function openLocalAnalysisCache(root, config, scope, diffSha256) {
    const { head, ...partition } = archiveIdentity(config, { local: true });
    const key = `${head}-${digest(JSON.stringify({ scope, diffSha256 }))}`;
    privateDirectory(root);
    const directory = privateDirectory(
        join(privateDirectory(join(root, 'analysis')), digest(JSON.stringify(partition))),
    );
    const entry = (name) => ({
        key: name,
        head: keyPattern.exec(name)[1],
        directory: join(directory, name),
    });
    const current = entry(key);
    const corrupt = (candidate, error) =>
        new Error(
            `Local analysis checkpoint ${candidate.key} is corrupt: ${error instanceof SyntaxError ? 'Invalid checkpoint JSON.' : error.message}`,
            { cause: error },
        );

    return {
        async lock(run) {
            // The inherited descriptor shares the parent's open file description. Closing
            // the parent descriptor releases the lock, including on process termination.
            const fd = openSync(
                join(directory, `${key}.lock`),
                constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW,
                0o600,
            );
            try {
                const result = spawnSync('flock', ['-x', '3'], {
                    stdio: ['ignore', 'ignore', 'ignore', fd],
                });
                if (result.status !== 0)
                    throw new Error('Could not lock the local review checkpoint.', {
                        cause: result.error,
                    });
                return await run();
            } finally {
                closeSync(fd);
            }
        },

        exact() {
            return lstatSync(current.directory, { throwIfNoEntry: false }) ? current : null;
        },

        ancestors(acceptHead, coversScope) {
            const candidates = [];
            for (const name of readdirSync(directory).sort()) {
                if (!keyPattern.test(name)) continue;
                const candidate = entry(name);
                if (candidate.head === head || !acceptHead(candidate.head)) continue;
                try {
                    const path = join(candidate.directory, 'manifest.json');
                    if (!lstatSync(candidate.directory).isDirectory() || !lstatSync(path).isFile())
                        throw new Error('Expected a regular checkpoint directory and manifest.');
                    const manifest = JSON.parse(readFileSync(path, 'utf8'));
                    if (!manifest || Array.isArray(manifest) || typeof manifest !== 'object')
                        throw new Error('Expected a checkpoint manifest object.');
                    if (
                        !matchesArchiveIdentity(manifest, 'analysis', config, {
                            previousHead: candidate.head,
                            local: true,
                        })
                    )
                        continue;
                    if (coversScope(manifest)) candidates.push(candidate);
                } catch (error) {
                    // Without readable coverage, this ancestor might have been selected.
                    // Only fail if it outranks the candidates with verified coverage.
                    candidates.push({ ...candidate, error: corrupt(candidate, error) });
                }
            }
            return candidates;
        },

        read(candidate, verify) {
            if (candidate.error) throw candidate.error;
            try {
                if (!lstatSync(candidate.directory).isDirectory())
                    throw new Error('Expected a regular checkpoint directory.');
                const manifest = readManifest(candidate.directory, 'analysis', config, {
                    previousHead: candidate.head,
                    local: true,
                });
                const identity = `${manifest.head}-${digest(JSON.stringify({ scope: manifest.scope, diffSha256: manifest.diffSha256 }))}`;
                if (
                    manifest.producer?.type !== 'local' ||
                    manifest.producer.key !== candidate.key ||
                    identity !== candidate.key
                )
                    throw new Error('Checkpoint producer or scope identity mismatch.');
                return verify(candidate.directory, manifest);
            } catch (error) {
                throw corrupt(candidate, error);
            }
        },

        save({ report, session }, metadata) {
            const temp = mkdtempSync(join(directory, '.writing-'));
            try {
                writeFileSync(join(temp, 'opencode-report.md'), report, { mode: 0o600 });
                writeFileSync(join(temp, 'opencode-session.json'), session, { mode: 0o600 });
                writeManifest(temp, 'analysis', config, {
                    ...metadata,
                    producer: { type: 'local', key },
                });
                renameSync(temp, current.directory);
            } finally {
                rmSync(temp, { recursive: true, force: true });
            }
            return { head, key };
        },
    };
}

export function validLocalAnalysisSource(source) {
    const name = typeof source?.key === 'string' && keyPattern.exec(source.key);
    return !!name && name[1] === source.head;
}
