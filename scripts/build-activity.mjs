import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_OUTPUT = 'assets/activity.svg';
const DEFAULT_LOGIN = 'oct1st68';
const GRAPHQL_URL = 'https://api.github.com/graphql';
const QUERY = `query($login: String!) {
  user(login: $login) {
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
          }
        }
      }
    }
  }
}`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FONT_SANS = "'Inter', 'Helvetica Neue', Arial, 'Liberation Sans', 'DejaVu Sans', sans-serif";
const FONT_MONO = "'JetBrains Mono', 'Liberation Mono', 'DejaVu Sans Mono', Menlo, Consolas, monospace";

function parseArgs(argv) {
  const args = { input: null, output: DEFAULT_OUTPUT, login: process.env.GITHUB_LOGIN || DEFAULT_LOGIN };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--input' && argv[i + 1]) {
      args.input = argv[i + 1];
      i += 1;
    } else if (flag === '--output' && argv[i + 1]) {
      args.output = argv[i + 1];
      i += 1;
    } else if (flag === '--login' && argv[i + 1]) {
      args.login = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function extractCalendar(payload) {
  const calendar =
    payload?.data?.user?.contributionsCollection?.contributionCalendar ??
    payload?.user?.contributionsCollection?.contributionCalendar ??
    payload?.contributionCalendar ??
    payload;
  if (!calendar || !Array.isArray(calendar.weeks) || calendar.weeks.length === 0) {
    throw new Error('Invalid contribution calendar payload');
  }
  return calendar;
}

async function fetchCalendar(login) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    throw new Error('GITHUB_TOKEN is required when --input is not provided');
  }
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'oct1st68-profile-activity',
    },
    body: JSON.stringify({ query: QUERY, variables: { login } }),
  });
  if (!response.ok) {
    throw new Error(`GitHub GraphQL API failed with HTTP ${response.status}`);
  }
  const payload = await response.json();
  if (Array.isArray(payload.errors) && payload.errors.length > 0) {
    throw new Error(`GitHub GraphQL API error: ${payload.errors.map((e) => e.message).join('; ')}`);
  }
  return extractCalendar(payload);
}

function levelForCount(count) {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  return 4;
}

const LEVEL_STYLES = [
  { r: 1.9, fill: '#2a2a2e', opacity: 0.9 },
  { r: 2.9, fill: '#7c2a0c', opacity: 0.92 },
  { r: 3.5, fill: '#b53200', opacity: 0.95 },
  { r: 4.1, fill: '#e04103', opacity: 0.98 },
  { r: 4.7, fill: '#fd4701', opacity: 1.0 },
];

function formatMonthYear(dateStr) {
  const parts = dateStr.split('-').map(Number);
  return `${MONTHS[parts[1] - 1]} ${parts[0]}`;
}

function formatShortDate(dateStr) {
  const parts = dateStr.split('-').map(Number);
  return `${MONTHS[parts[1] - 1]} ${parts[2]}`;
}

function computeStats(calendar) {
  const days = [];
  for (const week of calendar.weeks) {
    for (const day of week.contributionDays || []) {
      days.push({
        date: String(day.date),
        count: Number(day.contributionCount) || 0,
      });
    }
  }
  let summed = 0;
  let activeDays = 0;
  let currentStreak = 0;
  let longestStreak = 0;
  let peak = { date: '', count: 0 };
  for (const day of days) {
    summed += day.count;
    if (day.count > 0) {
      activeDays += 1;
      currentStreak += 1;
      if (currentStreak > longestStreak) longestStreak = currentStreak;
      if (day.count > peak.count) peak = day;
    } else {
      currentStreak = 0;
    }
  }
  const total = typeof calendar.totalContributions === 'number' ? calendar.totalContributions : summed;
  const firstDate = days[0]?.date || '';
  const lastDate = days[days.length - 1]?.date || '';
  const rangeLabel = firstDate && lastDate ? `${formatMonthYear(firstDate)} - ${formatMonthYear(lastDate)}` : '';
  return { total, activeDays, longestStreak, peak, rangeLabel };
}

function buildSvg(calendar, login) {
  const stats = computeStats(calendar);
  const weeks = calendar.weeks.slice(-53);
  const gridX = 82;
  const gridY = 128;
  const colStep = 11.4;
  const rowStep = 13.5;

  const monthLabels = [];
  let lastMonth = -1;
  let lastLabelX = -100;
  for (let wi = 0; wi < weeks.length; wi += 1) {
    const days = weeks[wi].contributionDays || [];
    const firstOfMonth = days.find((d) => Number(String(d.date).split('-')[2]) === 1);
    const sample = firstOfMonth || (wi === 0 ? days[0] : null);
    if (!sample) continue;
    const month = Number(String(sample.date).split('-')[1]) - 1;
    const x = gridX + wi * colStep;
    if (month !== lastMonth && x - lastLabelX >= 28) {
      monthLabels.push(
        `<text x="${x.toFixed(1)}" y="${gridY - 12}" fill="#a8a8a3" font-family="${FONT_MONO}" font-size="11.5" font-weight="500">${MONTHS[month]}</text>`,
      );
      lastMonth = month;
      lastLabelX = x;
    }
  }

  const dayLabels = [
    { row: 1, text: 'Mon' },
    { row: 3, text: 'Wed' },
    { row: 5, text: 'Fri' },
  ].map(
    (item) =>
      `<text x="34" y="${(gridY + item.row * rowStep + 4).toFixed(1)}" fill="#a8a8a3" font-family="${FONT_MONO}" font-size="11.5" font-weight="500">${item.text}</text>`,
  );

  const circles = [];
  const halos = [];
  for (let wi = 0; wi < weeks.length; wi += 1) {
    const days = weeks[wi].contributionDays || [];
    const cx = gridX + wi * colStep;
    for (let di = 0; di < days.length; di += 1) {
      const day = days[di];
      const count = Number(day.contributionCount) || 0;
      const level = levelForCount(count);
      const spec = LEVEL_STYLES[level];
      const dateObj = new Date(`${day.date}T00:00:00Z`);
      const row = Number.isNaN(dateObj.getTime()) ? di : dateObj.getUTCDay();
      const cy = gridY + row * rowStep;
      const cxStr = cx.toFixed(1);
      const cyStr = cy.toFixed(1);
      if (level === 0) {
        circles.push(`<circle cx="${cxStr}" cy="${cyStr}" r="${spec.r}" fill="${spec.fill}" opacity="${spec.opacity}"/>`);
      } else {
        const label = `${day.date}: ${count} ${count === 1 ? 'contribution' : 'contributions'}`;
        if (level === 4) {
          halos.push(`<circle class="peak-ring" cx="${cxStr}" cy="${cyStr}" r="5.5" fill="none" stroke="#fd4701" stroke-width="0.9" opacity="0.5"/>`);
        }
        const cls = level === 4 ? ' class="peak-dot"' : '';
        circles.push(`<circle${cls} cx="${cxStr}" cy="${cyStr}" r="${spec.r}" fill="${spec.fill}" opacity="${spec.opacity}"><title>${escapeXml(label)}</title></circle>`);
      }
    }
  }

  const legendStartX = 564;
  const legendY = 258;
  const legendDots = LEVEL_STYLES.map(
    (spec, idx) =>
      `<circle cx="${(legendStartX + idx * 16).toFixed(1)}" cy="${legendY - 4}" r="${spec.r}" fill="${spec.fill}" opacity="${spec.opacity}"/>`,
  );

  const statItems = [
    `${stats.activeDays} active ${stats.activeDays === 1 ? 'day' : 'days'}`,
    `Longest streak: ${stats.longestStreak}d`,
  ];
  if (stats.peak.count > 0) {
    statItems.push(`Peak: ${stats.peak.count} (${formatShortDate(stats.peak.date)})`);
  }

  const totalText = `${stats.total} ${stats.total === 1 ? 'contribution' : 'contributions'}`;
  const titleId = 'act-title';
  const descId = 'act-desc';
  const descText = `${totalText} for ${login} across ${stats.rangeLabel || 'the last year'}, rendered as a halftone dot calendar.`;
  const handlePillText = stats.rangeLabel ? `@${login} · ${stats.rangeLabel}` : `@${login}`;
  const pillWidth = Math.min(310, Math.max(150, Math.round(handlePillText.length * 7.6 + 34)));
  const pillX = 686 - pillWidth;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 292" width="720" height="292" role="img" aria-labelledby="${titleId} ${descId}">
<title id="${titleId}">${escapeXml(totalText)}</title>
<desc id="${descId}">${escapeXml(descText)}</desc>
<defs>
<clipPath id="act-clip"><rect width="720" height="292" rx="24"/></clipPath>
<pattern id="act-bg-dots" width="14" height="14" patternUnits="userSpaceOnUse"><circle cx="7" cy="7" r="0.9" fill="#1d1d1f"/></pattern>
</defs>
<style>
@keyframes peakPulse { 0%, 100% { opacity: 0.98; } 50% { opacity: 0.56; } }
@keyframes ringPulse { 0%, 100% { opacity: 0.65; } 50% { opacity: 0.2; } }
.peak-dot { animation: peakPulse 4.2s ease-in-out infinite; }
.peak-ring { animation: ringPulse 4.2s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .peak-dot, .peak-ring { animation: none; } }
</style>
<g clip-path="url(#act-clip)">
<rect width="720" height="292" rx="24" fill="#000000"/>
<rect width="720" height="292" fill="url(#act-bg-dots)"/>
<circle cx="40" cy="36" r="5" fill="#fd4701"/>
<text x="55" y="41" fill="#a8a8a3" font-family="${FONT_SANS}" font-size="16" font-weight="600" letter-spacing="1.0">04 / ACTIVITY</text>
<rect x="${pillX}" y="20" width="${pillWidth}" height="32" rx="16" fill="#1e1e20" stroke="#3a3a3d" stroke-width="1"/>
<circle cx="${pillX + 16}" cy="36" r="3.8" fill="#fd4701"/>
<text x="${pillX + 27}" y="40.5" fill="#d8d8d4" font-family="${FONT_MONO}" font-size="12" font-weight="500">${escapeXml(handlePillText)}</text>
<text x="34" y="84" fill="#ffffff" font-family="${FONT_SANS}" font-size="31" font-weight="700" letter-spacing="-1.0">${escapeXml(totalText)} <tspan fill="#a8a8a3" font-size="22" font-weight="600" letter-spacing="-0.4">in the last year</tspan><tspan fill="#fd4701">.</tspan></text>
<rect x="24" y="102" width="672" height="128" rx="16" fill="#090909" stroke="#222225" stroke-width="1"/>
${monthLabels.join('\n')}
${dayLabels.join('\n')}
${halos.join('\n')}
${circles.join('\n')}
<line x1="34" y1="238" x2="686" y2="238" stroke="#1e1e21" stroke-width="1"/>
<text x="34" y="259" fill="#d8d8d4" font-family="${FONT_MONO}" font-size="12.5" font-weight="500">${escapeXml(statItems.join('  ·  '))}</text>
<text x="${legendStartX - 14}" y="259" text-anchor="end" fill="#a8a8a3" font-family="${FONT_MONO}" font-size="11.5" font-weight="500">Less</text>
${legendDots.join('\n')}
<text x="${(legendStartX + 4 * 16 + 14).toFixed(1)}" y="259" fill="#a8a8a3" font-family="${FONT_MONO}" font-size="11.5" font-weight="500">More</text>
</g>
<rect x="0.5" y="0.5" width="719" height="291" rx="23.5" fill="none" stroke="#2a2a2c" stroke-width="1"/>
</svg>
`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const calendar = args.input
    ? extractCalendar(JSON.parse(fs.readFileSync(args.input, 'utf8')))
    : await fetchCalendar(args.login);
  const svg = buildSvg(calendar, args.login);
  const dir = path.dirname(args.output);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(args.output, svg, 'utf8');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
