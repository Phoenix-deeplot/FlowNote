#!/usr/bin/env node
/**
 * 流记 · FlowNote 发布文档自动同步脚本（零外部依赖）
 * 用法：
 *   node scripts/sync-release-docs.mjs --version v2.9.2 [--repo owner/repo] [--cloud-url https://zhitree.top] [--dry-run]
 */

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    version: '',
    repo: process.env.GITHUB_REPOSITORY || 'Phoenix-deeplot/FlowNote',
    cloudUrl: process.env.CLOUD_SITE_URL || 'https://flownote.zhitree.top',
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--version' && argv[i + 1]) opts.version = argv[++i];
    else if (a === '--repo' && argv[i + 1]) opts.repo = argv[++i];
    else if (a === '--cloud-url' && argv[i + 1]) opts.cloudUrl = argv[++i].replace(/\/+$/, '');
    else if (a === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

function replaceTag(content, tagName, value) {
  const re = new RegExp(`(<!-- ${tagName} -->)[\\s\\S]*?(<!-- \\/${tagName} -->)`, 'g');
  const count = (content.match(re) || []).length;
  return {
    next: content.replace(re, `$1${value}$2`),
    count,
  };
}

function safeGitCommits(currentTag) {
  try {
    const tagsRaw = execSync('git tag --sort=-creatordate', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf-8')
      .trim();
    const tags = tagsRaw ? tagsRaw.split(/\r?\n/).filter((t) => t && t !== currentTag) : [];
    const range = tags.length > 0 ? `${tags[0]}..HEAD` : '-n 15';
    const cmd = tags.length > 0 ? `git log ${range} --pretty=format:"- %s"` : `git log ${range} --pretty=format:"- %s"`;
    const log = execSync(cmd, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf-8').trim();
    return log || '- 常规优化与文档同步。';
  } catch {
    return '- 常规优化与文档同步。';
  }
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.version) {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
  opts.version = `v${pkg.version}`;
}
const tag = opts.version.startsWith('v') ? opts.version : `v${opts.version}`;
const bare = tag.slice(1);
const date = new Date().toISOString().slice(0, 10);
const repoUrl = `https://github.com/${opts.repo}`;
const apkUrl = `${repoUrl}/releases/download/${tag}/FlowNote-${tag}.apk`;
const ipaUrl = `${repoUrl}/releases/download/${tag}/FlowNote-${tag}-unsigned.ipa`;

const summary = [];

function updateFile(relPath, transform) {
  const abs = path.join(ROOT, relPath);
  if (!fs.existsSync(abs)) {
    summary.push(`SKIP (missing): ${relPath}`);
    return;
  }
  const orig = fs.readFileSync(abs, 'utf-8');
  const { next, hits } = transform(orig);
  const changed = next !== orig;
  if (!opts.dryRun && changed) {
    fs.writeFileSync(abs, next, 'utf-8');
  }
  summary.push(`${opts.dryRun ? '[DRY] ' : ''}${changed ? 'UPDATED' : 'UNCHANGED'} (${hits} marks): ${relPath}`);
}

// 1. package.json
updateFile('package.json', (raw) => {
  const obj = JSON.parse(raw);
  obj.version = bare;
  return { next: JSON.stringify(obj, null, 2) + '\n', hits: 1 };
});

// 2. Android build.gradle versionName
updateFile('apps/web/android/app/build.gradle', (raw) => {
  const next = raw.replace(/versionName\s+"[^"]+"/, `versionName "${bare}"`);
  return { next, hits: next !== raw ? 1 : 0 };
});

// 3. README.md & README_EN.md (clean URL & badge regex updates — never put HTML comments inside URLs!)
for (const docPath of ['README.md', 'README_EN.md']) {
  updateFile(docPath, (raw) => {
    let cur = raw;
    let hits = 0;

    const badgeRe = /(shields\.io\/badge\/(?:release|Release)-)v[0-9]+\.[0-9]+\.[0-9]+([-\w.]*)(-)/g;
    const nextBadge = cur.replace(badgeRe, `$1${tag}$3`);
    if (nextBadge !== cur) { hits++; cur = nextBadge; }

    const apkRe = /https:\/\/github\.com\/[^/\s)]+\/[^/\s)]+\/releases\/download\/v[^/\s)]+\/FlowNote-v[^/\s)]+\.apk/g;
    const nextApk = cur.replace(apkRe, apkUrl);
    if (nextApk !== cur) { hits++; cur = nextApk; }

    const ipaRe = /https:\/\/github\.com\/[^/\s)]+\/[^/\s)]+\/releases\/download\/v[^/\s)]+\/FlowNote-v[^/\s)]+-unsigned\.ipa/g;
    const nextIpa = cur.replace(ipaRe, ipaUrl);
    if (nextIpa !== cur) { hits++; cur = nextIpa; }

    for (const [k, v] of [
      ['FLOWNOTE_VERSION', tag],
      ['FLOWNOTE_DATE', date],
      ['FLOWNOTE_APK_URL', apkUrl],
      ['FLOWNOTE_IPA_URL', ipaUrl],
      ['FLOWNOTE_REPO_URL', repoUrl],
      ['FLOWNOTE_CLOUD_URL', opts.cloudUrl],
    ]) {
      const r = replaceTag(cur, k, v);
      cur = r.next;
      hits += r.count;
    }
    return { next: cur, hits };
  });
}

// 4. CHANGELOG.md (prepend only if tag heading does not already exist)
updateFile('CHANGELOG.md', (raw) => {
  if (raw.includes(`## ${tag} `)) return { next: raw, hits: 0 };
  const marker = '<!-- CHANGELOG_TOP -->';
  if (!raw.includes(marker)) return { next: raw, hits: 0 };
  const notes = safeGitCommits(tag);
  const section = `${marker}\n\n## ${tag} (${date})\n\n${notes}\n`;
  return { next: raw.replace(marker, section), hits: 1 };
});

// 6. Sync external architecture demo HTML if present
const extArch = path.resolve(ROOT, '../demo/zhitree-architecture.html');
const dstArch = path.join(ROOT, 'docs/architecture.html');
if (fs.existsSync(extArch)) {
  if (!opts.dryRun) {
    fs.mkdirSync(path.dirname(dstArch), { recursive: true });
    fs.copyFileSync(extArch, dstArch);
  }
  summary.push(`${opts.dryRun ? '[DRY] ' : ''}SYNCED: docs/architecture.html <- ../demo/zhitree-architecture.html`);
}

console.log(`FlowNote release docs sync (${tag}, repo=${opts.repo}, cloud=${opts.cloudUrl})`);
for (const line of summary) console.log('  ' + line);
