import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { simpleGit } from 'simple-git';
import { findUp } from 'find-up';

function hashString(input) {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function detectStackHints(cwd) {
  const hints = new Set();
  const markers = [
    { file: 'package.json', hint: 'node' },
    { file: 'pnpm-lock.yaml', hint: 'node' },
    { file: 'yarn.lock', hint: 'node' },
    { file: 'package-lock.json', hint: 'node' },
    { file: 'go.mod', hint: 'go' },
    { file: 'Cargo.toml', hint: 'rust' },
    { file: 'pyproject.toml', hint: 'python' },
    { file: 'requirements.txt', hint: 'python' }
  ];

  for (const marker of markers) {
    if (fs.existsSync(path.join(cwd, marker.file))) {
      hints.add(marker.hint);
    }
  }

  return [...hints];
}

function cwdPrefix(repoRoot, cwd) {
  if (!repoRoot) return null;
  const rel = path.relative(repoRoot, cwd);
  const parts = rel.split(path.sep).filter(Boolean).slice(0, 2);
  return parts.length ? parts.join('/') : '.';
}

async function getGitContext(cwd) {
  const git = simpleGit({ baseDir: cwd, binary: 'git' });
  try {
    const root = await git.revparse(['--show-toplevel']);
    const branch = await git.revparse(['--abbrev-ref', 'HEAD']);
    let remote = '';
    try {
      remote = await git.raw(['config', '--get', 'remote.origin.url']);
    } catch {
      remote = '';
    }
    return { root: root.trim(), branch: branch.trim(), remote: remote.trim() };
  } catch {
    return null;
  }
}

export async function captureContext({ cwd = process.cwd(), config }) {
  const gitContext = await getGitContext(cwd);
  const repoRoot = gitContext?.root ?? null;
  const repoId = repoRoot ? hashString(`${repoRoot}::${gitContext?.remote ?? ''}`) : null;
  const prefix = cwdPrefix(repoRoot, cwd);
  const stackHints = detectStackHints(cwd);
  const shell = process.env.SHELL || process.env.ComSpec || 'unknown';
  const nodeVersion = process.version;
  const osName = `${os.platform()}-${os.release()}`;
  const repoRelativeCwd = repoRoot ? path.relative(repoRoot, cwd) : null;

  const raw = {
    repoRoot: config.context?.storeAbsolutePaths ? repoRoot : null,
    repoRelativeCwd: config.context?.storeAbsolutePaths ? repoRelativeCwd : prefix,
    branch: gitContext?.branch ?? null,
    remoteHash: gitContext?.remote ? hashString(gitContext.remote) : null
  };

  return {
    repoId,
    cwdPrefix: prefix,
    stackHints,
    shell,
    os: osName,
    nodeVersion,
    raw
  };
}

export async function detectProjectRoot(cwd = process.cwd()) {
  return findUp(['package.json', 'pnpm-lock.yaml', 'yarn.lock', 'go.mod', 'Cargo.toml'], { cwd });
}
