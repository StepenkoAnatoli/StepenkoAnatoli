#!/usr/bin/env node
// Builds the "Now streaming" profile banner, the two repo rows and the
// "Recently merged" list from public GitHub data, then rewrites the marked
// blocks in README.md. Plain Node 20+, no dependencies.
//
//   node scripts/build-profile.mjs                    # live public data
//   node scripts/build-profile.mjs --fixture data.json  # offline preview
//
// GITHUB_TOKEN is optional; it only raises the API rate limit.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(await readFile(join(root, 'profile.config.json'), 'utf8'));
const API = 'https://api.github.com';
const FONT = "'Segoe UI', Inter, 'Helvetica Neue', Arial, sans-serif";

// ---------- data ----------

async function gh(path) {
  const headers = { 'User-Agent': 'profile-banner-builder', Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(path.startsWith('http') ? path : API + path, { headers });
  if (!res.ok) throw new Error(`GitHub ${res.status} for ${path}`);
  return res;
}

async function loadLive(login) {
  const user = await (await gh(`/users/${login}`)).json();
  const repos = [];
  for (let page = 1; page <= 10; page++) {
    const batch = await (await gh(`/users/${login}/repos?type=owner&per_page=100&page=${page}`)).json();
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  const q = encodeURIComponent(`author:${login} is:pr is:merged is:public`);
  const search = await (await gh(`/search/issues?q=${q}&sort=updated&order=desc&per_page=50`)).json();
  const avatarRes = await gh(`${user.avatar_url}${user.avatar_url.includes('?') ? '&' : '?'}s=360`);
  const avatar = {
    type: avatarRes.headers.get('content-type') || 'image/png',
    base64: Buffer.from(await avatarRes.arrayBuffer()).toString('base64'),
  };
  return {
    user: { login: user.login, name: user.name, public_repos: user.public_repos, html_url: user.html_url },
    repos: repos.map((r) => ({
      name: r.name, html_url: r.html_url, description: r.description, language: r.language,
      stargazers_count: r.stargazers_count, pushed_at: r.pushed_at,
      fork: r.fork, archived: r.archived, private: r.private,
    })),
    mergedPrCount: search.total_count,
    mergedPrs: search.items.map((i) => ({
      title: i.title, html_url: i.html_url, number: i.number,
      repo: i.repository_url.split('/').pop(),
      merged_at: i.pull_request?.merged_at || i.closed_at,
    })),
    avatar,
  };
}

// ---------- helpers ----------

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const shortDate = (iso, withYear = false) => new Date(iso).toLocaleDateString('en-GB', {
  day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC',
});

// Rough text width in px for a sans-serif font, used to wrap and fit text.
function textWidth(s, size, bold = false) {
  let w = 0;
  for (const ch of s) {
    if ('il.,:;|!\'1'.includes(ch)) w += 0.3;
    else if ('mwMW@'.includes(ch)) w += 0.9;
    else if (ch === ' ') w += 0.3;
    else if (ch >= 'A' && ch <= 'Z') w += 0.68;
    else w += 0.55;
  }
  return w * size * (bold ? 1.06 : 1);
}

function wrap(text, size, maxWidth, maxLines) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (textWidth(next, size) <= maxWidth) { line = next; continue; }
    if (line) lines.push(line);
    line = word;
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length > maxLines || (lines.length === maxLines && words.join(' ') !== lines.join(' '))) {
    lines.length = maxLines;
    let last = lines[maxLines - 1];
    while (last && textWidth(`${last}…`, size) > maxWidth) last = last.slice(0, -1).trimEnd();
    lines[maxLines - 1] = `${last}…`;
  }
  return lines;
}

const PALETTES = [
  ['#7b1fa2', '#e5533b'], ['#c2410c', '#9f1239'], ['#0e7490', '#1d4ed8'],
  ['#9d174d', '#f97316'], ['#a16207', '#dc2626'], ['#1e40af', '#0891b2'],
  ['#6d28d9', '#db2777'], ['#047857', '#0e7490'],
];
// Same colours for a repo every day, but no two cards in a row alike.
function paletteIndex(name, taken) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  let i = h % PALETTES.length;
  while (taken.has(i) && taken.size < PALETTES.length) i = (i + 1) % PALETTES.length;
  taken.add(i);
  return i;
}

// ---------- SVG ----------

function bannerSvg({ name, stats, tagline, avatar, updated }) {
  const [first, ...rest] = name.toUpperCase().split(' ');
  const taglineLines = wrap(tagline, 15, 420, 2);
  const statsText = stats.join('  ·  ');
  const avatarHref = `data:${avatar.type};base64,${avatar.base64}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="840" height="360" viewBox="0 0 840 360" role="img" aria-label="${esc(`Now streaming: ${name}. ${statsText}. ${tagline}`)}">
  <defs>
    <clipPath id="frame"><rect width="840" height="360" rx="18"/></clipPath>
    <linearGradient id="fadeX" x1="0" x2="1" y1="0" y2="0">
      <stop offset="0" stop-color="#0b0b0f" stop-opacity="1"/>
      <stop offset="0.45" stop-color="#0b0b0f" stop-opacity="0.55"/>
      <stop offset="1" stop-color="#0b0b0f" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="fadeY" x1="0" x2="0" y1="0" y2="1">
      <stop offset="0.6" stop-color="#0b0b0f" stop-opacity="0"/>
      <stop offset="1" stop-color="#0b0b0f" stop-opacity="0.85"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.92" cy="0.1" r="0.7">
      <stop offset="0" stop-color="#f59e0b" stop-opacity="0.35"/>
      <stop offset="1" stop-color="#f59e0b" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <g clip-path="url(#frame)">
    <rect width="840" height="360" fill="#0b0b0f"/>
    <image x="480" y="0" width="360" height="360" preserveAspectRatio="xMidYMin slice" href="${avatarHref}" xlink:href="${avatarHref}"/>
    <rect x="480" y="0" width="360" height="360" fill="url(#glow)"/>
    <rect x="478" y="0" width="230" height="360" fill="url(#fadeX)"/>
    <rect x="0" y="0" width="840" height="360" fill="url(#fadeY)"/>
    <g font-family="${FONT}">
      <path d="M42 52 l9 5.5 l-9 5.5 z" fill="#e5533b"/>
      <text x="58" y="62" font-size="13" font-weight="700" letter-spacing="3.5" fill="#e5533b">NOW STREAMING</text>
      <text x="40" y="124" font-size="56" font-weight="800" letter-spacing="-1" fill="#fafaf9">${esc(first)}</text>
      <text x="40" y="180" font-size="56" font-weight="800" letter-spacing="-1" fill="#fafaf9">${esc(rest.join(' '))}</text>
      <rect x="41" y="200" width="104" height="24" rx="4" fill="none" stroke="#e5533b" stroke-width="1.5"/>
      <text x="93" y="217" font-size="12" font-weight="700" letter-spacing="1" text-anchor="middle" fill="#f87171">SEASON ${esc(updated.slice(-4))}</text>
      <text x="160" y="217" font-size="14" fill="#e4e4e7">${esc(statsText)}</text>
      ${taglineLines.map((l, i) => `<text x="40" y="${254 + i * 21}" font-size="15" fill="#a1a1aa">${esc(l)}</text>`).join('\n      ')}
      <rect x="40" y="${266 + taglineLines.length * 21 - 4}" width="142" height="38" rx="6" fill="#fafaf9"/>
      <path d="M58 ${266 + taglineLines.length * 21 + 8} l11 7 l-11 7 z" fill="#0b0b0f"/>
      <text x="78" y="${266 + taglineLines.length * 21 + 20}" font-size="15" font-weight="700" fill="#0b0b0f">View repos</text>
      <rect x="194" y="${266 + taglineLines.length * 21 - 4}" width="134" height="38" rx="6" fill="#3f3f46" fill-opacity="0.85"/>
      <circle cx="217" cy="${266 + taglineLines.length * 21 + 15}" r="8" fill="none" stroke="#fafaf9" stroke-width="1.6"/>
      <text x="217" y="${266 + taglineLines.length * 21 + 20}" font-size="12" font-weight="700" text-anchor="middle" fill="#fafaf9">i</text>
      <text x="234" y="${266 + taglineLines.length * 21 + 20}" font-size="15" font-weight="600" fill="#fafaf9">More info</text>
      <text x="820" y="346" font-size="11" text-anchor="end" fill="#fafaf9" fill-opacity="0.6">updated ${esc(updated)}</text>
    </g>
  </g>
</svg>
`;
}

function cardSvg({ repo, kind, index, blurb, colors }) {
  const [c1, c2] = colors;
  const title = repo.name.toUpperCase().replace(/[-_]/g, ' ');
  const titleSize = Math.min(19, Math.floor(176 / (textWidth(title, 1, true) || 1)));
  const lines = wrap(blurb, 11, 178, 2);
  const id = `${kind}${index}`;
  const meta = kind === 'top'
    ? `★ ${repo.stargazers_count}${repo.language ? ` · ${repo.language}` : ''}`
    : `S1:E${index} · updated ${shortDate(repo.pushed_at)}`;
  const label = kind === 'top'
    ? `Number ${index} on GitHub: ${repo.name}, ${repo.stargazers_count} stars. ${blurb}`
    : `Continue building, episode ${index}: ${repo.name}, updated ${shortDate(repo.pushed_at, true)}. ${blurb}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="172" viewBox="0 0 200 172" role="img" aria-label="${esc(label)}">
  <defs>
    <clipPath id="c${id}"><rect width="200" height="172" rx="10"/></clipPath>
    <clipPath id="a${id}"><rect width="200" height="106"/></clipPath>
    <linearGradient id="g${id}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <g clip-path="url(#c${id})" font-family="${FONT}">
    <rect width="200" height="172" fill="#16161b"/>
    <rect width="200" height="106" fill="url(#g${id})"/>
    <g clip-path="url(#a${id})" fill="none" stroke="#ffffff" stroke-opacity="0.18" stroke-width="2">
      ${[16, 34, 52, 70, 88].map((r) => `<circle cx="152" cy="34" r="${r}"/>`).join('')}
    </g>
    <rect y="66" width="200" height="40" fill="#000000" fill-opacity="0.18"/>
    ${kind === 'top' ? `<text x="188" y="36" font-size="30" font-weight="800" font-style="italic" text-anchor="end" fill="none" stroke="#ffffff" stroke-width="1.4">${String(index).padStart(2, '0')}</text>` : ''}
    <text x="12" y="94" font-size="${titleSize}" font-weight="800" fill="#ffffff">${esc(title)}</text>
    <rect y="106" width="200" height="3" fill="${kind === 'top' ? '#3f3f46' : '#e5533b'}"/>
    <text x="12" y="127" font-size="11" font-weight="700" fill="#e4e4e7">${esc(meta)}</text>
    ${lines.map((l, i) => `<text x="12" y="${145 + i * 14}" font-size="11" fill="#a1a1aa">${esc(l)}</text>`).join('\n    ')}
  </g>
</svg>
`;
}

// ---------- README blocks ----------

function replaceBlock(readme, name, body) {
  const start = `<!-- ${name}:start -->`;
  const end = `<!-- ${name}:end -->`;
  const a = readme.indexOf(start);
  const b = readme.indexOf(end);
  if (a === -1 || b === -1 || b < a) throw new Error(`README is missing the ${name} markers`);
  return `${readme.slice(0, a + start.length)}\n${body}\n${readme.slice(b)}`;
}

const mdText = (s) => String(s).replace(/([\\`*_[\]<>|])/g, '\\$1');

// ---------- main ----------

const fixtureArg = process.argv.indexOf('--fixture');
const data = fixtureArg > -1
  ? JSON.parse(await readFile(process.argv[fixtureArg + 1], 'utf8'))
  : await loadLive(config.user);

const exclude = new Set(config.exclude.map((n) => n.toLowerCase()));
const repos = data.repos.filter((r) => !r.fork && !r.archived && !r.private && !exclude.has(r.name.toLowerCase()));
const stars = repos.reduce((n, r) => n + r.stargazers_count, 0);
const langCount = {};
for (const r of repos) if (r.language) langCount[r.language] = (langCount[r.language] || 0) + 1;
const mainLanguage = Object.entries(langCount).sort((a, b) => b[1] - a[1])[0]?.[0];

const byPush = (a, b) => new Date(b.pushed_at) - new Date(a.pushed_at);
const n = config.cardsPerRow;
const continueRow = [...repos].sort(byPush).slice(0, n);
const topRow = [...repos].sort((a, b) => b.stargazers_count - a.stargazers_count || byPush(a, b)).slice(0, n);
const blurb = (r) => config.blurbs[r.name] || r.description || '';

const now = new Date();
const updated = shortDate(now.toISOString(), true);
const stats = [
  `${data.user.public_repos} public repos`,
  mainLanguage,
  `★ ${stars}`,
  `${data.mergedPrCount} merged PRs`,
].filter(Boolean);

// The picture on the banner's right side: a file from the repo (config.bannerImage),
// falling back to the GitHub avatar if the file is missing.
async function bannerPicture() {
  if (config.bannerImage) {
    try {
      const file = await readFile(join(root, config.bannerImage));
      const type = /\.png$/i.test(config.bannerImage) ? 'image/png' : 'image/jpeg';
      return { type, base64: file.toString('base64') };
    } catch {
      console.warn(`bannerImage ${config.bannerImage} not found, using the avatar`);
    }
  }
  return data.avatar;
}

const assets = join(root, 'assets');
await mkdir(assets, { recursive: true });
await writeFile(join(assets, 'now-streaming.svg'), bannerSvg({
  name: config.displayName || data.user.name || data.user.login,
  stats, tagline: config.tagline, avatar: await bannerPicture(), updated,
}));
for (const [kind, row] of [['continue', continueRow], ['top', topRow]]) {
  const taken = new Set();
  for (const [i, repo] of row.entries()) {
    const colors = PALETTES[paletteIndex(repo.name, taken)];
    await writeFile(join(assets, `${kind}-${i + 1}.svg`), cardSvg({ repo, kind, index: i + 1, blurb: blurb(repo), colors }));
  }
}

const cardLinks = (kind, row) => row
  .map((r, i) => `<a href="${r.html_url}"><img src="assets/${kind}-${i + 1}.svg" width="200" alt="${esc(`${r.name}: ${blurb(r)}`)}"></a>`)
  .join('\n');
const profileUrl = data.user.html_url || `https://github.com/${config.user}`;
const streaming = [
  `<a href="${profileUrl}?tab=repositories"><img src="assets/now-streaming.svg" width="840" alt="${esc(`Now streaming: ${config.displayName}. ${stats.join(' · ')}`)}"></a>`,
  '',
  '**Continue building** · most recently updated',
  '',
  '<p>',
  cardLinks('continue', continueRow),
  '</p>',
  '',
  '**Top on GitHub** · ranked by stars',
  '',
  '<p>',
  cardLinks('top', topRow),
  '</p>',
].join('\n');

const prs = data.mergedPrs
  .filter((p) => !exclude.has(p.repo.toLowerCase()))
  .sort((a, b) => new Date(b.merged_at) - new Date(a.merged_at))
  .slice(0, config.mergedPrs)
  .map((p) => `- [${mdText(p.title)}](${p.html_url}) · ${p.repo} · ${shortDate(p.merged_at)}`)
  .join('\n');

const readmePath = join(root, 'README.md');
let readme = await readFile(readmePath, 'utf8');
readme = replaceBlock(readme, 'streaming', streaming);
readme = replaceBlock(readme, 'merged-prs', prs || '_Nothing merged yet._');
await writeFile(readmePath, readme);
console.log(`Built banner, ${continueRow.length + topRow.length} cards and ${prs.split('\n').length} merged PRs.`);
