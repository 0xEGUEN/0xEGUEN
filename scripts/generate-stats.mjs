#!/usr/bin/env node
/**
 * Zero-dependency GitHub Profile SVG Generator for 0xEGUEN
 * Generates adaptive Dark & Light mode SVGs:
 *  1. stats-dark.svg / stats-light.svg   — GitHub Stats (with Rank Ring) + Most Used Languages
 *  2. streak-dark.svg / streak-light.svg — All-Time Total Contributions + Flame Ring Current Streak + Longest Streak
 *  3. activity-dark.svg / activity-light.svg — 52-Week Smooth Contribution Activity Graph
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const USERNAME = process.env.GITHUB_USERNAME || "0xEGUEN";
const TOKEN = process.env.GITHUB_TOKEN || "";
const OUT_DIR = process.env.OUT_DIR || "dist";

const LANG_COLORS = {
  TypeScript: "#3178c6",
  JavaScript: "#f1e05a",
  Astro: "#ff5a03",
  HTML: "#e34c26",
  CSS: "#563d7c",
  Python: "#3572A5",
  Java: "#b07219",
  "C++": "#f34b7d",
  C: "#555555",
  Shell: "#89e051",
  Dart: "#00B4AB",
  Vue: "#41b883",
  Svelte: "#ff3e00",
  Go: "#00ADD8",
  Rust: "#dea584",
  Kotlin: "#A97BFF",
  PHP: "#4F5D95",
};

const THEMES = {
  dark: {
    titleBlue: "#2f81f7",
    ringBlue: "#1f6feb",
    iconCyan: "#388bfd",
    labelText: "#8b949e",
    valueText: "#c9d1d9",
    gradeText: "#8b949e",
    streakNum: "#2f81f7",
    currentNum: "#c9d1d9",
    subDate: "#6e7681",
    divider: "#30363d",
    trackBg: "#21262d",
    cardBgStart: "#0d1117",
    cardBgEnd: "#131922",
    cardBorder: "#30363d",
    gridLine: "#21262d",
  },
  light: {
    titleBlue: "#0969da",
    ringBlue: "#0969da",
    iconCyan: "#0969da",
    labelText: "#59636e",
    valueText: "#1f2328",
    gradeText: "#424a53",
    streakNum: "#0969da",
    currentNum: "#1f2328",
    subDate: "#656d76",
    divider: "#d0d7de",
    trackBg: "#eaeef2",
    cardBgStart: "#ffffff",
    cardBgEnd: "#f6f8fa",
    cardBorder: "#d0d7de",
    gridLine: "#eaeef2",
  },
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function esc(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtComma(n) {
  return Number(n || 0).toLocaleString("en-US");
}

function formatShortDate(dateStr, includeYear = false) {
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-").map((v) => Number.parseInt(v, 10));
  if (!y || !m || !d) return dateStr;
  const base = `${MONTHS[m - 1]} ${d}`;
  return includeYear ? `${base}, ${y}` : base;
}

function formatRange(startStr, endStr, currentYear) {
  if (!startStr || !endStr) return "No streak yet";
  const startYear = Number.parseInt(startStr.slice(0, 4), 10);
  const endYear = Number.parseInt(endStr.slice(0, 4), 10);
  const showYear = startYear !== endYear || endYear !== currentYear;
  if (startStr === endStr) {
    return formatShortDate(startStr, showYear);
  }
  return `${formatShortDate(startStr, showYear)} - ${formatShortDate(endStr, showYear)}`;
}

async function fetchJson(url, options = {}) {
  const headers = {
    "User-Agent": "0xEGUEN-Profile-SVG-Generator",
    Accept: "application/vnd.github+json",
    ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.json();
}

async function graphqlRequest(query, variables = {}) {
  const payload = await fetchJson("https://api.github.com/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (payload.errors) {
    throw new Error(payload.errors[0]?.message || "GraphQL query error");
  }
  return payload.data;
}

async function fetchViaGraphQL() {
  const baseQuery = `
    query($login: String!) {
      user(login: $login) {
        name
        createdAt
        followers { totalCount }
        pullRequests(states: [OPEN, CLOSED, MERGED]) { totalCount }
        issues(states: [OPEN, CLOSED]) { totalCount }
        repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
          totalCount
          nodes {
            name
            stargazerCount
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
              edges {
                size
                node { name color }
              }
            }
          }
        }
        contributionsCollection {
          totalCommitContributions
          restrictedContributionsCount
          totalRepositoriesWithContributedCommits
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                contributionCount
                date
              }
            }
          }
        }
      }
    }
  `;

  const baseData = await graphqlRequest(baseQuery, { login: USERNAME });
  const u = baseData.user;
  if (!u) throw new Error("User not found via GraphQL");

  const createdYear = Number.parseInt(u.createdAt.slice(0, 4), 10);
  const currentYear = new Date().getUTCFullYear();

  // Build aliased multi-year contribution query for all-time total & streaks
  const yearAliases = [];
  for (let yr = createdYear; yr <= currentYear; yr++) {
    yearAliases.push(`
      y${yr}: contributionsCollection(from: "${yr}-01-01T00:00:00Z", to: "${yr}-12-31T23:59:59Z") {
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              contributionCount
              date
            }
          }
        }
      }
    `);
  }

  const historyData = await graphqlRequest(`
    query($login: String!) {
      user(login: $login) {
        ${yearAliases.join("\n")}
      }
    }
  `, { login: USERNAME });

  const dayMap = new Map();
  let allTimeContributions = 0;
  for (let yr = createdYear; yr <= currentYear; yr++) {
    const cal = historyData.user?.[`y${yr}`]?.contributionCalendar;
    if (!cal) continue;
    allTimeContributions += cal.totalContributions || 0;
    for (const w of cal.weeks || []) {
      for (const d of w.contributionDays || []) {
        dayMap.set(d.date, d.contributionCount || 0);
      }
    }
  }

  const allDays = [...dayMap.entries()]
    .map(([date, contributionCount]) => ({ date, contributionCount }))
    .sort((a, b) => a.date.localeCompare(b.date));

  let stars = 0;
  const langMap = new Map();
  for (const repo of u.repositories.nodes) {
    stars += repo.stargazerCount || 0;
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node.name;
      const prev = langMap.get(name) || { size: 0, color: edge.node.color || LANG_COLORS[name] || "#58a6ff" };
      prev.size += edge.size;
      langMap.set(name, prev);
    }
  }

  const cc = u.contributionsCollection;
  return {
    displayName: "Adwa Fattur Rahman",
    createdAt: u.createdAt.slice(0, 10),
    followers: u.followers.totalCount || 0,
    stars,
    lastYearCommits: (cc.totalCommitContributions || 0) + (cc.restrictedContributionsCount || 0),
    totalPRs: u.pullRequests.totalCount || 0,
    totalIssues: u.issues.totalCount || 0,
    contributedTo: cc.totalRepositoriesWithContributedCommits || 0,
    lastYearContributions: cc.contributionCalendar.totalContributions || 0,
    allTimeContributions,
    weeks52: cc.contributionCalendar.weeks || [],
    allDays,
    languages: serializeLanguages(langMap),
  };
}

async function fetchViaRestFallback() {
  const user = await fetchJson(`https://api.github.com/users/${USERNAME}`);
  const repos = await fetchJson(`https://api.github.com/users/${USERNAME}/repos?per_page=100&sort=updated`);
  const sourceRepos = repos.filter((r) => !r.fork);

  const oneYearAgo = Date.now() - 365 * 24 * 60 * 60 * 1000;
  const contributedTo = repos.filter((r) => new Date(r.pushed_at || 0).getTime() >= oneYearAgo).length;

  let totalPRs = 0;
  let totalIssues = 0;
  try {
    const [prsRes, issuesRes] = await Promise.all([
      fetchJson(`https://api.github.com/search/issues?q=author:${USERNAME}+type:pr&per_page=1`),
      fetchJson(`https://api.github.com/search/issues?q=author:${USERNAME}+type:issue&per_page=1`),
    ]);
    totalPRs = prsRes.total_count || 0;
    totalIssues = issuesRes.total_count || 0;
  } catch {
    // Ignore search rate limit if unauthenticated
  }

  let stars = 0;
  const langMap = new Map();
  await Promise.all(
    sourceRepos.slice(0, 18).map(async (repo) => {
      stars += repo.stargazers_count || 0;
      try {
        const repoLangs = await fetchJson(`https://api.github.com/repos/${USERNAME}/${repo.name}/languages`);
        for (const [name, bytes] of Object.entries(repoLangs)) {
          const prev = langMap.get(name) || { size: 0, color: LANG_COLORS[name] || "#58a6ff" };
          prev.size += bytes;
          langMap.set(name, prev);
        }
      } catch {
        if (repo.language) {
          const prev = langMap.get(repo.language) || { size: 0, color: LANG_COLORS[repo.language] || "#58a6ff" };
          prev.size += Math.max(1000, (repo.size || 10) * 100);
          langMap.set(name, prev);
        }
      }
    })
  );

  let allDays = [];
  let allTimeContributions = 0;
  let lastYearDays = [];
  let lastYearContributions = 0;

  try {
    const [allRes, lastRes] = await Promise.all([
      fetch(`https://github-contributions-api.jogruber.de/v4/${USERNAME}`),
      fetch(`https://github-contributions-api.jogruber.de/v4/${USERNAME}?y=last`),
    ]);
    if (allRes.ok) {
      const allJson = await allRes.json();
      allDays = (allJson.contributions || [])
        .map((d) => ({ date: d.date, contributionCount: d.count || 0 }))
        .sort((a, b) => a.date.localeCompare(b.date));
      allTimeContributions = Object.values(allJson.total || {}).reduce((s, n) => s + Number(n || 0), 0);
    }
    if (lastRes.ok) {
      const lastJson = await lastRes.json();
      lastYearDays = (lastJson.contributions || []).map((d) => ({
        date: d.date,
        contributionCount: d.count || 0,
      }));
      lastYearContributions =
        lastJson.total?.lastYear ?? lastYearDays.reduce((s, d) => s + d.contributionCount, 0);
    }
  } catch {
    // Fallback below if offline
  }

  if (lastYearDays.length === 0) {
    const today = new Date();
    for (let i = 363; i >= 0; i--) {
      const d = new Date(today);
      d.setUTCDate(today.getUTCDate() - i);
      lastYearDays.push({ date: d.toISOString().slice(0, 10), contributionCount: 0 });
    }
  }

  const weeks52 = [];
  for (let i = 0; i < lastYearDays.length; i += 7) {
    weeks52.push({ contributionDays: lastYearDays.slice(i, i + 7) });
  }

  return {
    displayName: "Adwa Fattur Rahman",
    createdAt: (user.created_at || "2022-01-07").slice(0, 10),
    followers: user.followers || 0,
    stars,
    lastYearCommits: lastYearContributions,
    totalPRs,
    totalIssues,
    contributedTo,
    lastYearContributions,
    allTimeContributions: allTimeContributions || lastYearContributions,
    weeks52,
    allDays: allDays.length > 0 ? allDays : lastYearDays,
    languages: serializeLanguages(langMap),
  };
}

function serializeLanguages(langMap) {
  const entries = [...langMap.entries()]
    .map(([name, info]) => ({ name, size: info.size, color: info.color || LANG_COLORS[name] || "#58a6ff" }))
    .filter((item) => item.size > 0)
    .sort((a, b) => b.size - a.size);

  const totalBytes = entries.reduce((sum, item) => sum + item.size, 0) || 1;
  return entries.slice(0, 6).map((item) => ({
    ...item,
    pct: (item.size / totalBytes) * 100,
  }));
}

/**
 * Official github-readme-stats CDF percentile rank formula
 */
function calculateRank({ commits, prs, issues, stars, followers }) {
  const expCdf = (x) => 1 - 2 ** -x;
  const logNormalCdf = (x) => x / (1 + x);

  const COMMITS_MEDIAN = 250;
  const COMMITS_WEIGHT = 2;
  const PRS_MEDIAN = 50;
  const PRS_WEIGHT = 3;
  const ISSUES_MEDIAN = 25;
  const ISSUES_WEIGHT = 1;
  const STARS_MEDIAN = 50;
  const STARS_WEIGHT = 4;
  const FOLLOWERS_MEDIAN = 10;
  const FOLLOWERS_WEIGHT = 1;
  const TOTAL_WEIGHT = COMMITS_WEIGHT + PRS_WEIGHT + ISSUES_WEIGHT + STARS_WEIGHT + FOLLOWERS_WEIGHT;

  const rankScore =
    1 -
    (COMMITS_WEIGHT * expCdf(commits / COMMITS_MEDIAN) +
      PRS_WEIGHT * expCdf(prs / PRS_MEDIAN) +
      ISSUES_WEIGHT * expCdf(issues / ISSUES_MEDIAN) +
      STARS_WEIGHT * logNormalCdf(stars / STARS_MEDIAN) +
      FOLLOWERS_WEIGHT * logNormalCdf(followers / FOLLOWERS_MEDIAN)) /
      TOTAL_WEIGHT;

  const percentile = rankScore * 100;
  const thresholds = [
    [1, "S"],
    [12.5, "A+"],
    [25, "A"],
    [37.5, "A-"],
    [50, "B+"],
    [62.5, "B"],
    [75, "B-"],
    [87.5, "C+"],
    [100, "C"],
  ];

  let level = "C";
  for (const [limit, grade] of thresholds) {
    if (percentile <= limit) {
      level = grade;
      break;
    }
  }

  return { level, progress: Math.max(0.12, Math.min(0.98, (100 - percentile) / 100)) };
}

function computeAllTimeStreaks(allDays, createdAt) {
  // Use UTC+7 (Asia/Jakarta) date ceiling so local commits today count cleanly without future-year padding zeros
  const nowJakarta = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const todayStr = nowJakarta.toISOString().slice(0, 10);

  const validDays = allDays.filter((d) => d.date >= createdAt && d.date <= todayStr);

  let longest = { count: 0, start: "", end: "" };
  let running = { count: 0, start: "", end: "" };

  for (const d of validDays) {
    if (d.contributionCount > 0) {
      if (running.count === 0) running.start = d.date;
      running.count += 1;
      running.end = d.date;
      if (running.count >= longest.count) {
        longest = { ...running };
      }
    } else {
      running = { count: 0, start: "", end: "" };
    }
  }

  // Current streak: count backwards from today (if today has 0 so far, check yesterday)
  let current = { count: 0, start: "", end: "" };
  for (let i = validDays.length - 1; i >= 0; i--) {
    const d = validDays[i];
    if (d.contributionCount > 0) {
      if (current.count === 0) current.end = d.date;
      current.start = d.date;
      current.count += 1;
    } else if (i === validDays.length - 1) {
      // Allow today to have 0 commits so far without breaking an active streak from yesterday
      continue;
    } else {
      break;
    }
  }

  return {
    current,
    longest,
    currentYear: Number.parseInt(todayStr.slice(0, 4), 10),
    todayStr,
  };
}

/**
 * Renders Top Row: GitHub Stats (with Rank Ring) + Most Used Languages
 */
function renderStatsAndLangsSvg(data, mode) {
  const t = THEMES[mode];
  const rank = calculateRank({
    commits: data.lastYearCommits,
    prs: data.totalPRs,
    issues: data.totalIssues,
    stars: data.stars,
    followers: data.followers,
  });

  const ringCx = 398;
  const ringCy = 126;
  const ringR = 40;
  const circumference = 2 * Math.PI * ringR;
  const dashOffset = circumference * (1 - rank.progress);

  // Language bar (x=504, y=76, width=340, height=9)
  const barX = 504;
  const barY = 76;
  const barW = 340;
  const barH = 9;
  const totalTopPct = data.languages.reduce((s, l) => s + l.pct, 0) || 100;

  let curX = barX;
  const barSegments = data.languages
    .map((lang, idx) => {
      const segW = Math.max(4, (lang.pct / totalTopPct) * barW);
      const w = idx === data.languages.length - 1 ? Math.max(2, barX + barW - curX) : segW;
      const el = `<rect x="${curX.toFixed(1)}" y="${barY}" width="${w.toFixed(1)}" height="${barH}" fill="${esc(lang.color)}" />`;
      curX += segW;
      return el;
    })
    .join("\n      ");

  // 2-column language legend
  const legendEls = data.languages
    .map((lang, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = col === 0 ? 504 : 684;
      const y = 112 + row * 28;
      return `
    <g>
      <circle cx="${x + 5}" cy="${y - 4}" r="5" fill="${esc(lang.color)}" />
      <text x="${x + 16}" y="${y}" class="sans" font-size="12" fill="${t.labelText}">
        <tspan fill="${t.valueText}" font-weight="500">${esc(lang.name)}</tspan>
        <tspan dx="3">${lang.pct.toFixed(2)}%</tspan>
      </text>
    </g>`;
    })
    .join("");

  const statRows = [
    {
      label: "Total Stars Earned:",
      value: fmtComma(data.stars),
      icon: `<path d="M8 .75l2.18 4.42 4.88.71-3.53 3.44.83 4.86L8 11.88l-4.36 2.3.83-4.86L.94 5.88l4.88-.71L8 .75z" fill="none" stroke="${t.iconCyan}" stroke-width="1.4" stroke-linejoin="round"/>`,
    },
    {
      label: "Total Commits (last year):",
      value: fmtComma(data.lastYearCommits),
      icon: `<g fill="none" stroke="${t.iconCyan}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.2 5.2A6.5 6.5 0 1 1 1.6 9"/><polyline points="1.4 2.2 1.8 5.5 5.1 5.1"/><polyline points="8 4.6 8 8.2 10.6 9.6"/></g>`,
    },
    {
      label: "Total PRs:",
      value: fmtComma(data.totalPRs),
      icon: `<g fill="none" stroke="${t.iconCyan}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="4" cy="3.5" r="2"/><circle cx="4" cy="12.5" r="2"/><circle cx="12" cy="12.5" r="2"/><line x1="4" y1="5.5" x2="4" y2="10.5"/><path d="M12 10.5V6.5a2.5 2.5 0 0 0-2.5-2.5H7.5"/><polyline points="9.2 2 7.2 4 9.2 6"/></g>`,
    },
    {
      label: "Total Issues:",
      value: fmtComma(data.totalIssues),
      icon: `<g fill="none" stroke="${t.iconCyan}" stroke-width="1.4" stroke-linecap="round"><circle cx="8" cy="8" r="6.5"/><line x1="8" y1="4.8" x2="8" y2="8.6"/><circle cx="8" cy="11.4" r="0.6" fill="${t.iconCyan}"/></g>`,
    },
    {
      label: "Contributed to (last year):",
      value: fmtComma(data.contributedTo),
      icon: `<g fill="none" stroke="${t.iconCyan}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2.2A1.8 1.8 0 0 1 4.8.5h7.7v13H4.8A1.8 1.8 0 0 0 3 15.2V2.2z"/><path d="M3 13.5h9.5"/><line x1="6" y1="4" x2="10" y2="4"/></g>`,
    },
  ];

  const rowsMarkup = statRows
    .map((r, i) => {
      const y = 72 + i * 28;
      return `
    <g transform="translate(36, ${y - 12})">
      ${r.icon}
    </g>
    <text x="62" y="${y}" class="sans" font-size="13.5" font-weight="600" fill="${t.labelText}">${esc(r.label)}</text>
    <text x="276" y="${y}" class="sans" font-size="13.5" font-weight="700" fill="${t.valueText}">${esc(r.value)}</text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 208" width="880" height="208" role="img" aria-label="${esc(data.displayName)}'s GitHub Stats and Most Used Languages">
  <defs>
    <clipPath id="langPill-${mode}">
      <rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="4.5" />
    </clipPath>
  </defs>

  <style>
    .sans { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif; }
    @keyframes rankAnim {
      from { stroke-dashoffset: ${circumference.toFixed(1)}; }
      to { stroke-dashoffset: ${dashOffset.toFixed(1)}; }
    }
    .rank-arc {
      stroke-dasharray: ${circumference.toFixed(1)};
      stroke-dashoffset: ${dashOffset.toFixed(1)};
      animation: rankAnim 1.1s cubic-bezier(0.4, 0, 0.2, 1) forwards;
    }
  </style>

  <!-- LEFT: GitHub Stats + Rank Ring -->
  <text x="36" y="34" class="sans" font-size="18" font-weight="600" fill="${t.titleBlue}">${esc(data.displayName)}'s GitHub Stats</text>
  ${rowsMarkup}

  <!-- Rank Ring -->
  <g>
    <circle cx="${ringCx}" cy="${ringCy}" r="${ringR}" fill="none" stroke="${t.ringBlue}" stroke-opacity="0.22" stroke-width="6" />
    <circle
      cx="${ringCx}"
      cy="${ringCy}"
      r="${ringR}"
      fill="none"
      stroke="${t.ringBlue}"
      stroke-width="6"
      stroke-linecap="round"
      transform="rotate(-90 ${ringCx} ${ringCy})"
      class="rank-arc"
    />
    <text x="${ringCx}" y="${ringCy + 8}" text-anchor="middle" class="sans" font-size="23" font-weight="700" fill="${t.gradeText}">${esc(rank.level)}</text>
  </g>

  <!-- RIGHT: Most Used Languages -->
  <text x="${barX}" y="54" class="sans" font-size="18" font-weight="600" fill="${t.titleBlue}">Most Used Languages</text>
  <rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="4.5" fill="${t.trackBg}" />
  <g clip-path="url(#langPill-${mode})">
      ${barSegments}
  </g>
  ${legendEls}
</svg>
`;
}

/**
 * Renders Bottom Row: 3-Column Total Contributions · Flame Ring Current Streak · Longest Streak
 */
function renderStreakSvg(data, mode) {
  const t = THEMES[mode];
  const streaks = computeAllTimeStreaks(data.allDays, data.createdAt);

  const createdLabel = `${formatShortDate(data.createdAt, true)} - Present`;
  const currentRange =
    streaks.current.count > 0
      ? formatRange(streaks.current.start, streaks.current.end, streaks.currentYear)
      : formatShortDate(streaks.todayStr, false);
  const longestRange =
    streaks.longest.count > 0
      ? formatRange(streaks.longest.start, streaks.longest.end, streaks.currentYear)
      : "No streak yet";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 184" width="880" height="184" role="img" aria-label="GitHub Contribution Streak for ${esc(USERNAME)}">
  <defs>
    <!-- Transparent cutout at 12 o'clock of the center ring for the flame icon -->
    <mask id="flameRingCutout-${mode}">
      <rect x="0" y="0" width="880" height="184" fill="white" />
      <circle cx="440" cy="28" r="13.5" fill="black" />
    </mask>
  </defs>

  <style>
    .sans { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, Helvetica, Arial, sans-serif; }
  </style>

  <!-- Column 1: Total Contributions -->
  <text x="236" y="76" text-anchor="middle" class="sans" font-size="28" font-weight="700" fill="${t.streakNum}">${fmtComma(data.allTimeContributions)}</text>
  <text x="236" y="114" text-anchor="middle" class="sans" font-size="14" font-weight="500" fill="${t.titleBlue}">Total Contributions</text>
  <text x="236" y="142" text-anchor="middle" class="sans" font-size="12" fill="${t.subDate}">${esc(createdLabel)}</text>

  <!-- Divider 1 -->
  <line x1="338" y1="24" x2="338" y2="158" stroke="${t.divider}" stroke-width="1.3" />

  <!-- Column 2: Current Streak with Flame Ring -->
  <circle cx="440" cy="68" r="40" fill="none" stroke="${t.ringBlue}" stroke-width="5" mask="url(#flameRingCutout-${mode})" />
  <!-- Vector Flame Icon at (440, 27) -->
  <g transform="translate(431.5, 16)">
    <path
      d="M8.5 1.2C8.9 4.4 6 6.2 5.4 9.1c-.4 1.9.7 3.5 2.1 4.1-.4-1.3.1-2.5 1.3-3.4.3 1.5 1.4 2.3 1.4 3.8 0 1.4-1 2.6-2.4 3 3.2-.2 5.7-2.8 5.7-6.1 0-3.2-2.1-5.6-3.4-7-.3 1.1-.9 1.7-1.7 2-.1-1.6-.1-3-.9-4.3z"
      fill="${t.titleBlue}"
    />
    <path
      d="M8.5 0C9.8 2.2 10.2 4 9.7 5.7c1-.6 1.7-1.6 1.9-2.8 2.2 2.2 3.6 4.9 3.6 7.8 0 4.2-3.1 7.3-6.7 7.3S1.8 14.9 1.8 10.7C1.8 6.8 4.9 3.8 8.5 0zm0 15.2c1.6 0 2.9-1.2 2.9-2.9 0-1.4-.9-2.5-1.9-3.5-.2 1-.9 1.7-1.8 2-.5-1.2-.4-2.5.4-3.7-1.7 1.1-2.6 2.9-2.6 4.8 0 1.9 1.3 3.3 3 3.3z"
      fill="${t.titleBlue}"
    />
  </g>
  <text x="440" y="78" text-anchor="middle" class="sans" font-size="28" font-weight="700" fill="${t.currentNum}">${fmtComma(streaks.current.count)}</text>
  <text x="440" y="132" text-anchor="middle" class="sans" font-size="14" font-weight="700" fill="${t.titleBlue}">Current Streak</text>
  <text x="440" y="156" text-anchor="middle" class="sans" font-size="12" fill="${t.subDate}">${esc(currentRange)}</text>

  <!-- Divider 2 -->
  <line x1="542" y1="24" x2="542" y2="158" stroke="${t.divider}" stroke-width="1.3" />

  <!-- Column 3: Longest Streak -->
  <text x="644" y="76" text-anchor="middle" class="sans" font-size="28" font-weight="700" fill="${t.streakNum}">${fmtComma(streaks.longest.count)}</text>
  <text x="644" y="114" text-anchor="middle" class="sans" font-size="14" font-weight="500" fill="${t.titleBlue}">Longest Streak</text>
  <text x="644" y="142" text-anchor="middle" class="sans" font-size="12" fill="${t.subDate}">${esc(longestRange)}</text>
</svg>
`;
}

function buildSmoothPath(points) {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const midX = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${midX} ${p0.y.toFixed(1)}, ${midX} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

function renderActivitySvg(data, mode) {
  const t = THEMES[mode];
  const recentWeeks = data.weeks52.slice(-52);
  const weeklyTotals = recentWeeks.map((w) => {
    const sum = (w.contributionDays || []).reduce((s, d) => s + (d.contributionCount || 0), 0);
    const firstDate = w.contributionDays?.[0]?.date || "";
    return { count: sum, date: firstDate };
  });

  const maxWeek = Math.max(4, ...weeklyTotals.map((w) => w.count));
  const peakWeek = Math.max(0, ...weeklyTotals.map((w) => w.count));

  const chartLeft = 46;
  const chartRight = 846;
  const chartTop = 64;
  const chartBottom = 144;
  const chartW = chartRight - chartLeft;
  const chartH = chartBottom - chartTop;

  const points = weeklyTotals.map((w, idx) => {
    const x = chartLeft + (idx / Math.max(1, weeklyTotals.length - 1)) * chartW;
    const ratio = w.count / maxWeek;
    const y = chartBottom - ratio * chartH;
    return { x, y, count: w.count, date: w.date };
  });

  const linePath = buildSmoothPath(points);
  const areaPath = `${linePath} L ${chartRight.toFixed(1)} ${chartBottom} L ${chartLeft.toFixed(1)} ${chartBottom} Z`;

  const monthLabels = [];
  let lastMonth = -1;
  let lastLabelX = -100;
  points.forEach((pt) => {
    if (!pt.date) return;
    const m = Number.parseInt(pt.date.slice(5, 7), 10) - 1;
    if (m >= 0 && m !== lastMonth && pt.x - lastLabelX >= 46 && pt.x <= chartRight - 16) {
      monthLabels.push(
        `<text x="${pt.x.toFixed(1)}" y="164" class="mono" font-size="10" fill="${t.labelText}">${MONTHS[m]}</text>`
      );
      lastMonth = m;
      lastLabelX = pt.x;
    }
  });

  let peakPoint = points[points.length - 1] || { x: chartRight, y: chartBottom };
  for (const pt of points) {
    if (pt.count === peakWeek && peakWeek > 0) peakPoint = pt;
  }

  const midY = ((chartTop + chartBottom) / 2).toFixed(1);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 182" width="880" height="182" role="img" aria-label="52-week GitHub contribution activity graph for ${esc(USERNAME)}">
  <defs>
    <linearGradient id="actBg-${mode}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${t.cardBgStart}" />
      <stop offset="100%" stop-color="${t.cardBgEnd}" />
    </linearGradient>
    <linearGradient id="areaFill-${mode}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${t.iconCyan}" stop-opacity="${mode === "dark" ? "0.28" : "0.18"}" />
      <stop offset="100%" stop-color="${t.iconCyan}" stop-opacity="0.0" />
    </linearGradient>
  </defs>

  <style>
    .mono { font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace; }
  </style>

  <rect x="1" y="1" width="878" height="180" rx="14" fill="url(#actBg-${mode})" stroke="${t.cardBorder}" stroke-width="1" />

  <text x="28" y="33" class="mono" font-size="11" font-weight="600" fill="${t.labelText}" letter-spacing="0.8">CONTRIBUTION ACTIVITY · LAST 52 WEEKS</text>
  <text x="852" y="33" text-anchor="end" class="mono" font-size="11" fill="${t.valueText}">
    <tspan fill="${t.titleBlue}" font-weight="600">${fmtComma(data.lastYearContributions)}</tspan>
    <tspan fill="${t.labelText}"> last yr · peak </tspan>
    <tspan fill="${t.valueText}" font-weight="600">${peakWeek}/wk</tspan>
  </text>
  <line x1="28" y1="47" x2="852" y2="47" stroke="${t.gridLine}" stroke-width="1" />

  <text x="36" y="${chartTop + 4}" text-anchor="end" class="mono" font-size="9.5" fill="${t.labelText}">${maxWeek}</text>
  <line x1="${chartLeft}" y1="${chartTop}" x2="${chartRight}" y2="${chartTop}" stroke="${t.gridLine}" stroke-width="1" stroke-dasharray="3 3" />

  <text x="36" y="${Number(midY) + 3}" text-anchor="end" class="mono" font-size="9.5" fill="${t.labelText}">${Math.round(maxWeek / 2)}</text>
  <line x1="${chartLeft}" y1="${midY}" x2="${chartRight}" y2="${midY}" stroke="${t.gridLine}" stroke-width="1" stroke-dasharray="3 3" />

  <text x="36" y="${chartBottom + 3}" text-anchor="end" class="mono" font-size="9.5" fill="${t.labelText}">0</text>
  <line x1="${chartLeft}" y1="${chartBottom}" x2="${chartRight}" y2="${chartBottom}" stroke="${t.gridLine}" stroke-width="1" />

  <path d="${areaPath}" fill="url(#areaFill-${mode})" />
  <path d="${linePath}" fill="none" stroke="${t.titleBlue}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />

  ${
    peakWeek > 0
      ? `<circle cx="${peakPoint.x.toFixed(1)}" cy="${peakPoint.y.toFixed(1)}" r="3.8" fill="${t.cardBgStart}" stroke="${t.titleBlue}" stroke-width="2" />`
      : ""
  }

  ${monthLabels.join("\n  ")}
</svg>
`;
}

async function main() {
  let data;
  if (TOKEN) {
    try {
      data = await fetchViaGraphQL();
      console.log(`Fetched GraphQL stats for ${USERNAME}: ${data.allTimeContributions} all-time contributions.`);
    } catch (err) {
      console.warn(`GraphQL failed (${err.message}), falling back to REST...`);
      data = await fetchViaRestFallback();
    }
  } else {
    data = await fetchViaRestFallback();
    console.log(`Fetched REST stats for ${USERNAME}: ${data.allTimeContributions} all-time contributions.`);
  }

  await mkdir(OUT_DIR, { recursive: true });

  await Promise.all([
    writeFile(join(OUT_DIR, "stats-dark.svg"), renderStatsAndLangsSvg(data, "dark"), "utf8"),
    writeFile(join(OUT_DIR, "stats-light.svg"), renderStatsAndLangsSvg(data, "light"), "utf8"),
    writeFile(join(OUT_DIR, "streak-dark.svg"), renderStreakSvg(data, "dark"), "utf8"),
    writeFile(join(OUT_DIR, "streak-light.svg"), renderStreakSvg(data, "light"), "utf8"),
    writeFile(join(OUT_DIR, "activity-dark.svg"), renderActivitySvg(data, "dark"), "utf8"),
    writeFile(join(OUT_DIR, "activity-light.svg"), renderActivitySvg(data, "light"), "utf8"),
  ]);

  console.log("Generated stats, streak, and activity SVGs (dark & light) in", OUT_DIR);
}

main().catch((err) => {
  console.error("Failed to generate profile SVGs:", err);
  process.exit(1);
});
