/*
 * hoodtek site.
 *
 * Reads one small JSON file of results and draws the page from it. No
 * framework and no build step, so it can be dropped on any static host.
 *
 * ONE RULE ABOUT TEXT FROM THE CHAIN
 *
 * Token names come from whoever deployed the token, which makes them
 * hostile input. Nothing from the data file is ever written as HTML:
 * every element is built with el() and filled through textContent, so a
 * token called <script> is displayed as those eight characters.
 */
(() => {
  const config = window.SITE_CONFIG ?? {};
  const $ = (id) => document.getElementById(id);
  let data = null;
  let selected = null;

  // ---------------------------------------------------------------- helpers

  /** Build an element. Children are nodes or strings; strings become text. */
  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  const SVG = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs = {}) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  }

  const whole = new Intl.NumberFormat('en-US');
  const count = (n) => (Number.isFinite(n) ? whole.format(n) : '–');

  /** 12,900 -> 12.9K, 4,200,000 -> $4.2M style compaction for money. */
  function money(n) {
    if (!Number.isFinite(n)) return '–';
    if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
    if (n >= 1e3) return `$${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}K`;
    return `$${Math.round(n)}`;
  }

  const percent = (part, of) => (of > 0 ? `${((100 * part) / of).toFixed(part / of < 0.1 ? 1 : 0)}%` : '–');

  /** A multiple, with the cap shown as a floor rather than a figure. */
  function multiple(x, cap) {
    if (!Number.isFinite(x)) return '–';
    if (cap && x >= cap) return `${cap}x+`;
    return `${x >= 10 ? x.toFixed(0) : x.toFixed(x >= 2 ? 1 : 2)}x`;
  }

  function ago(seconds) {
    const s = Math.max(0, Math.floor(Date.now() / 1000) - seconds);
    if (s < 90) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)}h ago`;
    return `${Math.round(s / 86400)}d ago`;
  }

  const monthYear = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' });
  const dayMonth = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
  const fullDate = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const asOf = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const fromDay = (iso) => new Date(`${iso}T12:00:00Z`);

  const symbolOf = (s) => (s ? `$${String(s).slice(0, 16)}` : 'unnamed');

  // ---------------------------------------------------------------- X / Twitter slot

  const X_PATH = 'M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z';
  function xGlyph() {
    const icon = svg('svg', { viewBox: '0 0 24 24', class: 'x-glyph', 'aria-hidden': 'true' });
    icon.append(svg('path', { d: X_PATH }));
    return icon;
  }

  function renderXNav() {
    const slot = $('x-nav');
    slot.replaceChildren(config.twitterUrl
      ? el('a', { href: config.twitterUrl, target: '_blank', rel: 'noopener', 'aria-label': 'hoodtek on X' }, xGlyph())
      : el('span', { class: 'soon', title: 'Coming soon' }, xGlyph(), el('span', { class: 'tag', text: 'soon' })));
  }

  // ---------------------------------------------------------------- stat tiles

  function tile(label, value, note) {
    return el('div', { class: 'tile' },
      el('div', { class: 'tile-label', text: label }),
      el('div', { class: 'tile-value', text: value }),
      note ? el('div', { class: 'tile-note', text: note }) : null);
  }

  // ---------------------------------------------------------------- meter list

  /**
   * How far calls went: one row per rung, bars on a shared scale.
   * Each bar is a share of the calls that were tracked, so the rows can
   * be compared with each other as well as read on their own.
   */
  function meters(bot) {
    const list = el('ul', { class: 'meters' });
    for (const rung of bot.ladder) {
      const share = rung.of > 0 ? rung.calls / rung.of : 0;
      const fill = el('div', { class: 'meter-fill' });
      fill.style.width = `${Math.max(0, Math.min(100, share * 100))}%`;
      if (rung.calls === 0) fill.style.display = 'none';
      list.append(el('li', { class: 'meter-row' },
        el('span', { class: 'meter-name', text: `${rung.multiple}x or more` }),
        el('div', { class: 'meter-track', role: 'img', 'aria-label': `${rung.calls} of ${rung.of} calls reached ${rung.multiple}x or more` }, fill),
        el('span', { class: 'meter-figure' }, count(rung.calls), el('span', { class: 'share', text: percent(rung.calls, rung.of) }))));
    }
    return list;
  }

  // ---------------------------------------------------------------- column chart

  /** A round axis maximum and step: 0 / 50 / 100 / 150, never 0 / 37 / 74. */
  function niceScale(max) {
    if (max <= 0) return { top: 4, step: 1 };
    const rough = max / 3;
    const power = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? 10 * power;
    const whole = Math.max(1, Math.round(step));
    return { top: Math.ceil(max / whole) * whole, step: whole };
  }

  /**
   * Calls per day. One series, so no legend: the card's title names it.
   * Columns are capped at 24px with a 2px gap, rounded at the data end and
   * square on the baseline; the grid is a recessive hairline.
   */
  function columnChart(days) {
    const W = 560; const H = 200;
    const pad = { top: 10, right: 6, bottom: 22, left: 34 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;
    const { top, step } = niceScale(Math.max(...days.map((d) => d.calls)));
    const slot = plotW / days.length;
    const barW = Math.max(2, Math.min(24, slot - 2));
    const y = (v) => pad.top + plotH - (v / top) * plotH;

    const wrap = el('div', { class: 'chart' });
    const tip = el('div', { class: 'tooltip', hidden: true });
    const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Calls per day for the last ${days.length} days` });

    for (let v = 0; v <= top; v += step) {
      root.append(svg('line', { class: v === 0 ? 'baseline' : 'gridline', x1: pad.left, x2: W - pad.right, y1: y(v), y2: y(v) }));
      const label = svg('text', { class: 'tick', x: pad.left - 6, y: y(v) + 4, 'text-anchor': 'end' });
      label.textContent = count(v);
      root.append(label);
    }

    // A few dates along the bottom, not one under every column.
    const marks = [0, Math.floor(days.length / 2), days.length - 1];
    for (const i of marks) {
      const label = svg('text', {
        class: 'tick', y: H - 6,
        x: pad.left + slot * i + slot / 2,
        'text-anchor': i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle',
      });
      label.textContent = dayMonth.format(fromDay(days[i].day));
      root.append(label);
    }

    const show = (i) => {
      const d = days[i];
      tip.replaceChildren(el('strong', { text: `${count(d.calls)} ${d.calls === 1 ? 'call' : 'calls'}` }), ` · ${fullDate.format(fromDay(d.day))}`);
      tip.hidden = false;
      const box = root.getBoundingClientRect();
      const scale = box.width / W;
      tip.style.left = `${(pad.left + slot * i + slot / 2) * scale}px`;
      tip.style.top = `${y(d.calls) * scale}px`;
    };
    const hide = () => { tip.hidden = true; };

    days.forEach((d, i) => {
      const x = pad.left + slot * i + (slot - barW) / 2;
      const h = (d.calls / top) * plotH;
      // The hit target is the whole slot, top to bottom: a 3px column on a
      // quiet day would otherwise be nearly impossible to hover.
      const band = svg('rect', { class: 'band', x: pad.left + slot * i, y: pad.top, width: slot, height: plotH, tabindex: '0' });
      band.setAttribute('aria-label', `${fullDate.format(fromDay(d.day))}: ${d.calls} calls`);
      band.addEventListener('pointerenter', () => show(i));
      band.addEventListener('pointerleave', hide);
      band.addEventListener('focus', () => show(i));
      band.addEventListener('blur', hide);
      root.append(band);
      if (d.calls > 0) {
        const r = Math.min(4, barW / 2, h);
        const base = pad.top + plotH;
        root.append(svg('path', {
          class: 'bar',
          d: `M${x},${base} V${base - h + r} Q${x},${base - h} ${x + r},${base - h} H${x + barW - r} Q${x + barW},${base - h} ${x + barW},${base - h + r} V${base} Z`,
        }));
      }
    });

    wrap.append(root, tip);

    // The same figures as a table, for anyone who would rather read them.
    const rows = [...days].reverse().map((d) => el('tr', {},
      el('td', { text: fullDate.format(fromDay(d.day)) }), el('td', { class: 'num', text: count(d.calls) })));
    wrap.append(el('details', { class: 'table-view' },
      el('summary', { text: 'View as a table' }),
      el('div', { class: 'table-scroll' },
        el('table', {}, el('thead', {}, el('tr', {}, el('th', { text: 'Day' }), el('th', { class: 'num', text: 'Calls' }))), el('tbody', {}, rows)))));
    return wrap;
  }

  // ---------------------------------------------------------------- recent calls

  /** Enough to show the run of recent form without becoming a scroll. */
  const SHOWN = 15;

  function recentTable(bot) {
    const rows = bot.recent.slice(0, SHOWN).map((call) => {
      const ran = Number.isFinite(call.best) && call.best >= 2;
      return el('tr', {},
        el('td', {}, el('div', { class: 'token', text: symbolOf(call.symbol), title: call.symbol ?? '' })),
        el('td', { class: 'when', text: ago(call.at) }),
        el('td', { class: 'num', text: money(call.mcap) }),
        el('td', { class: 'num' }, el('span', { class: `best ${ran ? 'ran' : 'flat'}` },
          el('span', { class: 'pip', 'aria-hidden': 'true' }),
          Number.isFinite(call.best) ? multiple(call.best, data.cap) : 'tracking')));
    });
    return el('div', { class: 'table-scroll' },
      el('table', {},
        el('thead', {}, el('tr', {},
          el('th', { text: 'Token' }), el('th', { text: 'Called' }),
          el('th', { class: 'num', text: 'Market cap at call' }), el('th', { class: 'num', text: 'Best since call' }))),
        el('tbody', {}, rows)));
  }

  // ---------------------------------------------------------------- panels

  function livePanel(bot) {
    const two = bot.ladder.find((r) => r.multiple === 2);
    const trackedNote = bot.trackedFrom && bot.since && bot.trackedFrom - bot.since > 86_400
      ? `of ${count(two.of)} calls tracked since ${dayMonth.format(new Date(bot.trackedFrom * 1000))}`
      : `of ${count(two.of)} calls`;

    return [
      el('div', { class: 'panel-head' },
        el('h3', { text: bot.name }),
        el('span', { class: 'where', text: bot.chain }),
        el('span', { class: 'status', text: bot.lastCallAt ? `Live · last call ${ago(bot.lastCallAt)}` : 'Live' })),

      el('div', { class: 'tiles' },
        tile('Calls made', count(bot.totals.calls), bot.since ? `since ${monthYear.format(new Date(bot.since * 1000))}` : null),
        tile('Last 7 days', count(bot.totals.calls7d), `${count(bot.totals.calls24h)} in the last 24 hours`),
        tile('Reached 2x or more', percent(two.calls, two.of), `${count(two.calls)} ${trackedNote}`),
        tile('Best call', bot.best ? multiple(bot.best.multiple, data.cap) : '–', bot.best ? symbolOf(bot.best.symbol) : null)),

      el('div', { class: 'two' },
        el('div', { class: 'card' },
          el('h4', { text: 'How far calls went' }),
          el('p', { class: 'sub', text: 'Share of tracked calls that reached each level' }),
          meters(bot)),
        el('div', { class: 'card' },
          el('h4', { text: 'Calls per day' }),
          el('p', { class: 'sub', text: `Last ${bot.daily.length} days` }),
          columnChart(bot.daily))),

      el('div', { class: 'card' },
        el('h4', { text: 'Latest calls' }),
        el('p', { class: 'sub', text: `The ${Math.min(SHOWN, bot.recent.length)} most recent, newest first` }),
        recentTable(bot)),
    ];
  }

  function testingPanel(bot) {
    const s = bot.scanning;
    return [
      el('div', { class: 'panel-head' },
        el('h3', { text: bot.name }),
        el('span', { class: 'where', text: bot.chain }),
        el('span', { class: 'status testing', text: 'In testing' })),
      el('div', { class: 'card', style: 'margin-bottom:10px' },
        el('h4', { text: 'Watching, not posting yet' }),
        el('p', { class: 'sub', style: 'margin-bottom:0', text: `${bot.name} is following every new pool on ${bot.chain} and recording how each one turns out. The channel opens soon.` })),
      el('div', { class: 'tiles' },
        tile('Pools seen', count(s.pairs), bot.since ? `since ${dayMonth.format(new Date(bot.since * 1000))}` : null),
        tile('Last 24 hours', count(s.pairs24h), 'new pools'),
        tile('With real liquidity', count(s.funded), percent(s.funded, s.pairs) + ' of pools seen'),
        tile('Readings taken', count(s.readings), 'price and liquidity checks')),
    ];
  }

  function unavailablePanel(bot) {
    return [el('div', { class: 'card' }, el('p', { class: 'muted', style: 'margin:0', text: `Results for ${bot.name ?? bot.id} are not available right now.` }))];
  }

  function renderPanel() {
    const bot = data.bots.find((b) => b.id === selected) ?? data.bots[0];
    const body = bot.status === 'live' ? livePanel(bot) : bot.status === 'testing' ? testingPanel(bot) : unavailablePanel(bot);
    const panel = $('panel');
    panel.setAttribute('aria-labelledby', `tab-${bot.id}`);
    panel.replaceChildren(...body);
  }

  function renderTabs() {
    const tabs = $('tabs');
    tabs.replaceChildren(...data.bots.map((bot) => {
      const button = el('button', {
        class: 'tab', role: 'tab', id: `tab-${bot.id}`, type: 'button',
        'aria-selected': String(bot.id === selected), 'aria-controls': 'panel',
        tabindex: bot.id === selected ? '0' : '-1',
      }, bot.name ?? bot.id, bot.status === 'testing' ? el('span', { class: 'tag', text: 'testing' }) : null);
      button.addEventListener('click', () => { selected = bot.id; renderTabs(); renderPanel(); });
      button.addEventListener('keydown', (event) => {
        const order = data.bots.map((b) => b.id);
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        selected = order[(order.indexOf(bot.id) + step + order.length) % order.length];
        renderTabs(); renderPanel();
        $(`tab-${selected}`).focus();
      });
      return button;
    }));
  }

  // ---------------------------------------------------------------- join

  const BLURB = {
    hoodtek: 'New launches on Robinhood Chain, called as they happen.',
    soltek: 'New launches on Solana, called as they happen.',
    nancetek: 'New launches on BNB Chain. In testing — the channel opens soon.',
  };

  function renderJoin() {
    const cards = (data?.bots ?? [{ id: 'hoodtek', name: 'hoodtek' }, { id: 'soltek', name: 'SOLtek' }, { id: 'nancetek', name: 'nancetek' }])
      .map((bot) => {
        const url = config.join?.[bot.id] ?? null;
        return el('div', { class: 'card join-card' },
          el('h3', { text: bot.name ?? bot.id }),
          el('p', { text: BLURB[bot.id] ?? '' }),
          url
            ? el('a', { class: 'button primary', href: url, target: '_blank', rel: 'noopener', text: 'Join on Telegram' })
            : el('span', { class: 'button', 'aria-disabled': 'true', text: 'Opening soon' }));
      });

    cards.push(el('div', { class: 'card join-card' },
      el('h3', {}, 'X / Twitter'),
      el('p', { text: 'Updates and the calls worth talking about.' }),
      config.twitterUrl
        ? el('a', { class: 'button', href: config.twitterUrl, target: '_blank', rel: 'noopener' }, xGlyph(), 'Follow on X')
        : el('span', { class: 'button', 'aria-disabled': 'true' }, xGlyph(), 'Coming soon')));

    $('join-grid').replaceChildren(...cards);
  }

  // ---------------------------------------------------------------- hero

  function renderHero() {
    const live = data.bots.filter((b) => b.status === 'live');
    const total = live.reduce((sum, b) => sum + (b.totals?.calls ?? 0), 0);
    if (total > 0) {
      $('hero-number').textContent = count(total);
      $('hero-bots').textContent = ['no', 'one', 'two', 'three', 'four'][live.length] ?? String(live.length);
      $('hero-figure').hidden = false;
    }
    // 'Live' is a claim about freshness, so it is only made while it is
    // true. A copy that has not been refreshed for a while says when its
    // numbers are from instead, and the dot stops glowing.
    const age = Math.floor(Date.now() / 1000) - data.generatedAt;
    const fresh = age < 20 * 60;
    $('updated').textContent = fresh
      ? `Live results · updated ${ago(data.generatedAt)}`
      : `Results as of ${asOf.format(new Date(data.generatedAt * 1000))}`;
    document.querySelector('.live-dot')?.classList.toggle('stale', !fresh);
  }

  // ---------------------------------------------------------------- load

  async function load() {
    try {
      const response = await fetch(`${config.dataUrl ?? 'data.json'}?t=${Math.floor(Date.now() / 60000)}`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`http ${response.status}`);
      const next = await response.json();
      if (!Array.isArray(next?.bots)) throw new Error('unexpected data');
      data = next;
      if (!selected || !data.bots.some((b) => b.id === selected)) selected = data.bots[0]?.id ?? null;
      renderHero(); renderTabs(); renderPanel(); renderJoin();
    } catch (error) {
      // Keep whatever is already on screen. A failed refresh should never
      // blank a page that was showing real numbers a moment ago.
      if (!data) {
        $('updated').textContent = 'Results are temporarily unavailable';
        $('panel').replaceChildren(el('p', { class: 'muted', text: 'Results could not be loaded. Please try again in a minute.' }));
      }
    }
  }

  renderXNav();
  renderJoin();
  load();
  setInterval(load, Math.max(30, config.refreshSeconds ?? 120) * 1000);
  // Keep "3 min ago" honest between refreshes.
  setInterval(() => { if (data) { renderHero(); } }, 30_000);
})();
