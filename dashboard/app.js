/* Token Radar dashboard — vanilla JS, reads window.RADAR from data.js, no network. */
(() => {
  'use strict';
  const R = window.RADAR;
  if (!R || !Array.isArray(R.rows)) return;

  const $ = (id) => document.getElementById(id);
  const fmtMoney = (n) => {
    if (n >= 1e9) return `$${(n / 1e9).toFixed(n >= 1e10 ? 1 : 2)}B`;
    if (n >= 1e6) return `$${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)}M`;
    if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
    return `$${n}`;
  };
  const fmtPct = (n) => (n === null || n === undefined ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(1)}%`);
  const pctClass = (n) => (n === null || n === undefined ? '' : n >= 0 ? 'up' : 'down');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const meter = (v, cls) => `<span class="meter ${cls}"><i style="width:${Math.max(2, Math.min(100, v))}%"></i></span>${Math.round(v)}`;
  const chainsHtml = (chains) => {
    const max = 3;
    const shown = chains.slice(0, max);
    const rest = chains.length - shown.length;
    return `<span class="badges">${shown.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}${rest > 0 ? `<span class="chip more">+${rest}</span>` : ''}</span>`;
  };

  /* ---------- state ---------- */
  const state = { q: '', cat: '', chain: '', minTvl: 0, watchOnly: false, sortKey: 'rank', sortDir: 1 };

  /* ---------- hero ---------- */
  const watchCovered = R.watchlist_covered;
  $('hero-stats').innerHTML = [
    { b: String(R.board_size), s: 'protocols ranked' },
    { b: `${watchCovered}/${R.watchlist_size}`, s: 'watchlist covered' },
    { b: String(R.early_size), s: 'early (< floor)' },
    { b: esc(R.as_of), s: 'snapshot as of' },
  ].map((x) => `<div class="stat"><b>${x.b}</b><span>${x.s}</span></div>`).join('');
  $('mver').textContent = R.model_version;

  const medals = ['1', '2', '3'];
  $('picks').innerHTML = R.rows.slice(0, 3).map((r, i) => `
    <div class="pick" data-slug="${esc(r.slug)}" role="button" tabindex="0" aria-label="Open ${esc(r.name)}">
      <span class="medal">${medals[i]}</span>
      <div class="cat">${esc(r.category || 'Uncategorized')}</div>
      <h3>${esc(r.name)}${r.on_watchlist ? '<span class="wl-badge">watchlist</span>' : ''}</h3>
      <div class="val">${fmtMoney(r.implied_value_usd)} <span class="sub">implied launch value</span></div>
      <div class="sub">${fmtMoney(r.tvl_usd)} TVL · ${r.chains.length} chain${r.chains.length === 1 ? '' : 's'} · 7d ${fmtPct(r.change_7d)}</div>
      <div class="bars">
        <div class="bar-row"><span>confidence</span>${meter(r.confidence, 'm-conf')}</div>
        <div class="bar-row"><span>farm urgency</span>${meter(r.urgency, 'm-urg')}</div>
      </div>
    </div>`).join('');

  /* ---------- filters ---------- */
  const cats = [...new Set(R.rows.map((r) => r.category || 'Uncategorized'))].sort();
  const chainSet = new Set();
  for (const r of R.rows) for (const c of r.chains) chainSet.add(c);
  $('category').innerHTML = `<option value="">All categories</option>${cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}`;
  $('chain').innerHTML = `<option value="">All chains</option>${[...chainSet].sort().map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}`;

  function filtered() {
    const q = state.q.toLowerCase();
    let rows = R.rows.filter((r) => {
      if (state.watchOnly && !r.on_watchlist) return false;
      if (state.cat && (r.category || 'Uncategorized') !== state.cat) return false;
      if (state.chain && !r.chains.includes(state.chain)) return false;
      if (r.tvl_usd < state.minTvl) return false;
      if (q) {
        const hay = `${r.name} ${r.slug} ${r.category || ''} ${r.chains.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const k = state.sortKey;
    const dir = state.sortDir;
    rows = [...rows].sort((a, b) => {
      let va = k === 'rank' ? a.rank : a[k];
      let vb = k === 'rank' ? b.rank : b[k];
      if (va === null || va === undefined) va = -Infinity;
      if (vb === null || vb === undefined) vb = -Infinity;
      if (typeof va === 'string') return dir * String(va).localeCompare(String(vb));
      return dir * (va - vb);
    });
    return rows;
  }

  /* ---------- board ---------- */
  const COLS = [
    { key: 'rank', label: '#' },
    { key: 'name', label: 'Protocol' },
    { key: 'category', label: 'Category' },
    { key: 'chains', label: 'Chains' },
    { key: 'tvl_usd', label: 'TVL' },
    { key: 'change_7d', label: '7d' },
    { key: 'implied_value_usd', label: 'Implied value' },
    { key: 'confidence', label: 'Confidence' },
    { key: 'urgency', label: 'Urgency' },
  ];

  function renderBoard() {
    const rows = filtered();
    $('count').textContent = `${rows.length} of ${R.rows.length} protocols`;
    const head = `<thead><tr>${COLS.map((c) => `<th data-key="${c.key}" class="${c.key === 'chains' || c.key === 'name' || c.key === 'category' ? '' : 'num'} ${state.sortKey === c.key ? 'sorted' : ''} ${state.sortDir === -1 ? '' : ''} ${state.sortDir === 1 && state.sortKey === c.key ? 'asc' : ''}">${c.label}</th>`).join('')}</tr></thead>`;
    const body = rows.length === 0
      ? '<tbody><tr><td colspan="9" style="text-align:center;color:var(--muted);padding:30px">No protocol matches these filters.</td></tr></tbody>'
      : `<tbody>${rows.slice(0, 300).map((r) => `
        <tr data-slug="${esc(r.slug)}" tabindex="0" aria-label="${esc(r.name)}, rank ${r.rank}">
          <td class="rank">${r.rank}</td>
          <td class="pname">${esc(r.name)}${r.on_watchlist ? '<span class="wl-badge">watchlist</span>' : ''}</td>
          <td class="hide-sm"><span class="cat-chip">${esc(r.category || 'Uncategorized')}</span></td>
          <td class="hide-sm">${chainsHtml(r.chains)}</td>
          <td class="num">${fmtMoney(r.tvl_usd)}</td>
          <td class="num ${pctClass(r.change_7d)} hide-sm">${fmtPct(r.change_7d)}</td>
          <td class="num val-cell">${fmtMoney(r.implied_value_usd)}</td>
          <td class="num hide-sm">${meter(r.confidence, 'm-conf')}</td>
          <td class="num hide-sm">${meter(r.urgency, 'm-urg')}</td>
        </tr>`).join('')}</tbody>`;
    $('board').innerHTML = `<table>${head}${body}</table>`;
    $('board').querySelectorAll('th').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.dataset.key;
        if (state.sortKey === key) state.sortDir = -state.sortDir;
        else { state.sortKey = key; state.sortDir = key === 'rank' ? 1 : -1; }
        renderBoard();
      });
    });
    $('board').querySelectorAll('tr[data-slug]').forEach((tr) => {
      tr.addEventListener('click', () => openDetail(tr.dataset.slug));
      tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') openDetail(tr.dataset.slug); });
    });
  }

  /* ---------- detail modal ---------- */
  function openDetail(slug) {
    const r = R.rows.find((x) => x.slug === slug);
    if (!r) return;
    const m = r.model;
    const stepHtml = r.farm_steps.map((s, i) => `<div class="step"><span class="n">${i + 1}</span><div>${esc(s)}</div></div>`).join('');
    $('detail').innerHTML = `
      <button class="close" aria-label="Close">✕</button>
      <h2 id="detail-title">${esc(r.name)}${r.on_watchlist ? '<span class="wl-badge">watchlist</span>' : ''}</h2>
      <div class="cat-line">Rank #${r.rank} · <span class="cat-chip">${esc(r.category || 'Uncategorized')}</span> · ${r.chains.map((c) => `<span class="chip">${esc(c)}</span>`).join(' ')}${r.listed_at ? ` · listed ${esc(r.listed_at)} (${r.age_days ?? '?'} days)` : ' · listed date unknown'}</div>
      <div class="kpis">
        <div class="kpi hero-kpi"><b>${fmtMoney(r.implied_value_usd)}</b><span>Implied launch value</span></div>
        <div class="kpi"><b>${fmtMoney(r.tvl_usd)}</b><span>TVL</span></div>
        <div class="kpi"><b class="${pctClass(r.change_7d)}">${fmtPct(r.change_7d)}</b><span>TVL 7d</span></div>
        <div class="kpi"><b>${meter(r.confidence, 'm-conf')}</b><span>Confidence</span></div>
        <div class="kpi"><b>${meter(r.urgency, 'm-urg')}</b><span>Farm urgency</span></div>
      </div>
      <div class="model-box">
        <h4>How the implied value is built — model ${esc(R.model_version)}</h4>
        <div class="eq">TVL ${fmtMoney(r.tvl_usd)} × median ${esc(m.comparables >= 1 ? '' : 'snapshot-wide ')}multiple ${m.median_multiple.toFixed(4)} (${m.comparables} comparable${m.comparables === 1 ? '' : 's'} in ${esc(r.category || 'Uncategorized')}) = base ${fmtMoney(m.base_value_usd)}</div>
        <table>
          <tr><td>Momentum multiplier (7d ${fmtPct(m.growth_pct)}, weight ${R.model.momentum_weight})</td><td>× ${m.momentum_multiplier.toFixed(4)}</td></tr>
          <tr><td>Multi-chain breadth (${r.chains.length} chain${r.chains.length === 1 ? '' : 's'})</td><td>× ${m.breadth_multiplier.toFixed(4)}</td></tr>
          <tr><td>Freshness (${r.age_days === null ? 'age unknown' : `${r.age_days} days old`})</td><td>× ${m.freshness_multiplier.toFixed(4)}</td></tr>
          <tr><td><b>Implied launch value</b></td><td><b>${fmtMoney(r.implied_value_usd)}</b></td></tr>
        </table>
        <p style="color:var(--muted);font-size:.8rem;margin:10px 0 0">This estimates what a token launch would be worth at the category's going valuation — not a prediction that a token comes, or when. "Records no token" ≠ "will never have one".</p>
      </div>
      <div class="steps"><h4>How to farm ${esc(r.name)}</h4>${stepHtml}</div>`;
    $('modal-backdrop').hidden = false;
    document.body.style.overflow = 'hidden';
    $('detail').querySelector('.close').addEventListener('click', closeDetail);
    $('detail').querySelector('.close').focus();
  }
  function closeDetail() {
    $('modal-backdrop').hidden = true;
    document.body.style.overflow = '';
  }
  $('modal-backdrop').addEventListener('click', (e) => { if (e.target === $('modal-backdrop')) closeDetail(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('modal-backdrop').hidden) closeDetail(); });

  /* ---------- live market ---------- */
  $('live').innerHTML = `
    <h2>Live market — what comparables trade at today</h2>
    <table><thead><tr><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">MCap/TVL</th><th class="num">7d</th></tr></thead>
    <tbody>${R.live.map((p) => `<tr><td>${esc(p.name)}</td><td><span class="cat-chip">${esc(p.category || 'Uncategorized')}</span></td><td class="num">${fmtMoney(p.tvl_usd)}</td><td class="num">${p.mcap_usd ? fmtMoney(p.mcap_usd) : '—'}</td><td class="num">${p.mcap_usd && p.tvl_usd > 0 ? (p.mcap_usd / p.tvl_usd).toFixed(2) : '—'}</td><td class="num ${pctClass(p.change_7d)}">${fmtPct(p.change_7d)}</td></tr>`).join('')}</tbody></table>
    <p style="color:var(--muted);font-size:.82rem">These are the token-bearing protocols the implied-value model reads: each pre-token protocol inherits the median market-cap-to-TVL multiple of its own category.</p>`;

  /* ---------- about the model ---------- */
  const M = R.model;
  $('about').innerHTML = `
    <h2>About the model <span style="color:var(--accent-2)">${esc(R.model_version)}</span></h2>
    <p style="color:var(--muted);max-width:72ch">Every pre-token protocol gets an implied launch value built only from the sealed snapshot's own figures — no hand-kept lists, no special cases. The comparable multiple is the median market-cap-to-TVL ratio of the token-bearing protocols of the same category in this snapshot; categories with fewer than ${M.min_comparables} comparables use the snapshot-wide median.</p>
    <ul>${R.model_notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
    <div class="consts">
      <div class="const"><b>Momentum</b> weight ${M.momentum_weight}, 7d clamped ${M.momentum_floor}%…+${M.momentum_cap}%</div>
      <div class="const"><b>Breadth</b> +${M.breadth_step} per chain, up to ${M.breadth_cap}</div>
      <div class="const"><b>Freshness</b> ${M.freshness_bands.map((b) => `&lt;${b.days}d ×${b.mult}`).join(', ')}, else ×0.90</div>
      <div class="const"><b>Multiple clamp</b> ${M.multiple_floor}…${M.multiple_cap}</div>
      <div class="const"><b>Value cap</b> $${(M.implied_cap / 1e12).toFixed(0)}T</div>
      <div class="const"><b>Snapshot</b> ${esc(R.as_of)} · floor ${fmtMoney(R.floor_usd)} · source ${esc(R.source)}</div>
    </div>`;

  /* ---------- events ---------- */
  $('search').addEventListener('input', (e) => { state.q = e.target.value.trim(); renderBoard(); });
  $('category').addEventListener('change', (e) => { state.cat = e.target.value; renderBoard(); });
  $('chain').addEventListener('change', (e) => { state.chain = e.target.value; renderBoard(); });
  $('min-tvl').addEventListener('change', (e) => { state.minTvl = Number(e.target.value); renderBoard(); });
  $('watch-only').addEventListener('change', (e) => { state.watchOnly = e.target.checked; renderBoard(); });
  document.querySelectorAll('.pick').forEach((el) => {
    el.addEventListener('click', () => openDetail(el.dataset.slug));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') openDetail(el.dataset.slug); });
  });

  renderBoard();

  /* Deep links: index.html?detail=<slug> opens a protocol; ?cat=&chain=&q= pre-filters the board. */
  const params = new URLSearchParams(location.search);
  const dl = params.get('detail');
  const dcat = params.get('cat');
  const dchain = params.get('chain');
  const dq = params.get('q');
  if (dcat && cats.includes(dcat)) { state.cat = dcat; $('category').value = dcat; }
  if (dchain && chainSet.has(dchain)) { state.chain = dchain; $('chain').value = dchain; }
  if (dq) { state.q = dq; $('search').value = dq; }
  if (dcat || dchain || dq) renderBoard();
  if (dl) openDetail(dl);
})();
