// ממשק המשתמש — React (ללא שלב build: htm במקום JSX)
import { MapManager } from './map.js';
import { layerSwatch, featureColor, STATUS_LABELS } from './styles.js';
import { esc, fmtNum, fmtDate, titleOf } from './popups.js';

const { useState, useEffect, useRef, useMemo, useCallback } = React;
const html = htm.bind(React.createElement);

// ── מצב ב-URL (כמו באתר המקורי: #layers=...) ─────────────────────────────
function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  return {
    nb: h.get('nb') != null ? h.get('nb').split(',').filter(Boolean) : null,
    layers: h.get('layers') != null ? h.get('layers').split(',').filter(Boolean) : null,
    base: h.get('base'),
    view: h.get('lat') && h.get('lng') ? { lat: +h.get('lat'), lng: +h.get('lng'), z: +h.get('z') } : null,
  };
}

const isMobile = () => window.matchMedia('(max-width: 768px)').matches;

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

// ── רכיבים ────────────────────────────────────────────────────────────────
function Swatch({ layer }) {
  const bg = layerSwatch(layer);
  const cls = layer.geom === 'point' ? 'swatch dot' : layer.geom === 'line' ? 'swatch line' : 'swatch';
  return html`<span class=${cls} style=${{ background: bg }}></span>`;
}

function NeighborhoodFilter({ catalog, stats, selected, setSelected, onCard, colorByNb, setColorByNb, mask, setMask }) {
  const toggle = id => { const s = new Set(selected); s.has(id) ? s.delete(id) : s.add(id); setSelected(s); };
  return html`
    <div class="sidebar-section">
      <h3>שכונות <span class="h3-aside">${selected.size} / ${catalog.neighborhoods.length} נבחרו</span></h3>
      ${catalog.neighborhoods.map(n => html`
        <div class="nb-row" key=${n.id}>
          <input type="checkbox" class="chk" id=${'nb-' + n.id} checked=${selected.has(n.id)} onChange=${() => toggle(n.id)} />
          <span class="swatch" style=${{ background: n.color }}></span>
          <label for=${'nb-' + n.id}>${n.name}${n.officialName !== n.name ? html`<span class="nb-official">(${n.officialName})</span>` : null}</label>
          <button class="nb-card-btn" onClick=${() => onCard(n.id)} title="כרטיס מידע לשכונה">כרטיס</button>
        </div>`)}
      <div class="btn-row">
        <button class="btn" onClick=${() => setSelected(new Set(catalog.neighborhoods.map(n => n.id)))}>בחר הכל</button>
        <button class="btn" onClick=${() => setSelected(new Set())}>בטל הכל</button>
      </div>
      <label class="toggle-line"><input type="checkbox" class="chk" checked=${colorByNb} onChange=${e => setColorByNb(e.target.checked)} /> צביעת הפריטים לפי שכונה</label>
      <label class="toggle-line"><input type="checkbox" class="chk" checked=${mask} onChange=${e => setMask(e.target.checked)} /> החשכת האזור שמחוץ לשכונות הנבחרות</label>
    </div>`;
}

function SubPanel({ layer, filters, setFilter, data }) {
  const flt = filters[layer.key] || {};
  return html`
    <div class="subpanel">
      ${layer.description ? html`<div class="sp-desc">${layer.description}</div>` : null}
      ${(layer.filters || []).map(f => {
        const values = (layer.filterValues || {})[f.field] || [];
        const excluded = flt[f.field] || new Set();
        const setAll = on => setFilter(layer.key, f.field, on ? new Set() : new Set(values.map(v => v.value)));
        return html`<div key=${f.field}>
          <div class="sp-title">${f.label}</div>
          ${values.map(v => html`
            <label class="sp-row" key=${v.value}>
              <input type="checkbox" class="chk" checked=${!excluded.has(v.value)} onChange=${() => {
                const s = new Set(excluded); s.has(v.value) ? s.delete(v.value) : s.add(v.value); setFilter(layer.key, f.field, s);
              }} />
              ${layer.style && layer.style.colorBy && layer.style.colorBy.field === f.field
                ? html`<span class="swatch" style=${{ background: featureColor(layer, { [f.field]: v.value }) }}></span>` : null}
              <span class="v">${v.value}</span><span class="c">${v.count}</span>
            </label>`)}
          <div class="sp-actions"><button class="linkbtn" onClick=${() => setAll(true)}>הכל</button><button class="linkbtn" onClick=${() => setAll(false)}>ללא</button></div>
        </div>`;
      })}
      <div class="sp-title">מקור</div>
      <div class="sp-src">
        ${layer.officialLayerName ? html`שכבה רשמית: <b>${layer.officialLayerName}</b><br/>` : null}
        ${layer.layerLastEditDate ? html`עדכון השכבה במקור: ${fmtDate(layer.layerLastEditDate)}<br/>` : null}
        ${layer.recordDateRange ? html`טווח תאריכי עדכון ברשומות: ${fmtDate(layer.recordDateRange[0])} – ${fmtDate(layer.recordDateRange[1])}<br/>` : null}
        סטטוס: ${layer.statusCount && layer.statusCount.verified ? html`<span class="vbadge verified">✔ ${layer.statusCount.verified}</span> ` : null}
        ${layer.statusCount && layer.statusCount.official_unverified ? html`<span class="vbadge official_unverified">◐ ${layer.statusCount.official_unverified}</span>` : null}
        ${layer.historical ? html`<br/>שכבה היסטורית מטבעה — מוצגת כ"עדכניות לא אומתה".` : null}
        <br/><a href=${layer.url} target="_blank" rel="noopener">↗ השכבה במקור הרשמי</a>
      </div>
    </div>`;
}

function LayersPanel({ catalog, active, toggleLayer, counts, filters, setFilter, data, loading, setAll }) {
  const [query, setQuery] = useState('');
  const [closed, setClosed] = useState(() => new Set(catalog.categories.filter(c => c.collapsed).map(c => c.id)));
  const [panel, setPanel] = useState(null);
  const q = query.trim();
  const activeCount = [...active].filter(k => catalog.layers.find(l => l.key === k)).length;
  return html`
    <div class="sidebar-section">
      <h3>שכבות (${activeCount} פעילות)</h3>
      <input class="input" placeholder="חיפוש שכבה..." value=${query} onInput=${e => setQuery(e.target.value)} style=${{ marginBottom: '6px' }} />
      ${catalog.categories.map(cat => {
        const layers = catalog.layers.filter(l => l.category === cat.id && (!q || l.title.includes(q) || (l.officialLayerName || '').includes(q)));
        if (!layers.length) return null;
        const isClosed = closed.has(cat.id) && !q;
        const on = layers.filter(l => active.has(l.key)).length;
        return html`<div key=${cat.id}>
          <div class=${'layer-group-title' + (isClosed ? ' closed' : '')} onClick=${() => { const s = new Set(closed); s.has(cat.id) ? s.delete(cat.id) : s.add(cat.id); setClosed(s); }}>
            <span class="caret">▼</span> ${cat.title} <span class="grp-count">${on ? `${on} פעילות` : ''}</span>
          </div>
          ${isClosed ? null : layers.map(l => {
            const c = counts[l.key];
            const avail = l.available;
            return html`<div key=${l.key}>
              <div class=${'layer-item' + (l.parent ? ' child' : '') + (avail ? '' : ' unavailable')} title=${avail ? '' : 'לא נמצא מידע רשמי זמין בחמש השכונות'}>
                <input type="checkbox" id=${'ly-' + l.key} checked=${active.has(l.key)} disabled=${!avail} onChange=${() => toggleLayer(l.key)} />
                <${Swatch} layer=${l} />
                <label for=${'ly-' + l.key}>${l.title}${loading.has(l.key) ? ' …' : ''}</label>
                <span class=${'count-badge' + (avail ? '' : ' zero')} title=${c != null ? 'פריטים מוצגים לפי הסינון הנוכחי' : 'סך הפריטים בחמש השכונות'}>${avail ? (c != null ? fmtNum(c) : fmtNum(l.count)) : '—'}</span>
                <button class=${'layer-legend-btn' + (panel === l.key ? ' on' : '')} title="סינון, מקור ופרטים" onClick=${() => setPanel(panel === l.key ? null : l.key)}>⋯</button>
              </div>
              ${panel === l.key ? (avail ? html`<${SubPanel} layer=${l} filters=${filters} setFilter=${setFilter} data=${data} />`
                : html`<div class="subpanel"><span class="vbadge missing">○ לא נמצא מידע רשמי זמין</span><div class="sp-src" style=${{ marginTop: '6px' }}>השכבה הרשמית "${l.officialLayerName || l.title}" אינה מכילה פריטים בתחום חמש השכונות (נבדק ${fmtDate(catalog.fetchedAt)}).<br/><a href=${l.url} target="_blank" rel="noopener">↗ השכבה במקור</a></div></div>`) : null}
            </div>`;
          })}
        </div>`;
      })}
      <div class="btn-row">
        <button class="btn" onClick=${() => setAll('reset')}>איפוס תצוגה</button>
        <button class="btn" onClick=${() => setAll('all')} title="מפעיל את כל השכבות (פרט למבנים ולתכניות המוסתרות)">הצג הכל</button>
        <button class="btn" onClick=${() => setAll('none')}>הסתר הכל</button>
      </div>
    </div>`;
}

function SearchSection({ catalog, data, selected, onPick, ensureLayer }) {
  const [q, setQ] = useState('');
  useEffect(() => { if (q.length >= 2) ensureLayer('plans'); }, [q.length >= 2]);
  const results = useMemo(() => {
    const s = q.trim();
    if (s.length < 2) return [];
    const out = [];
    const seen = new Map(); // שכבה+כותרת → תוצאה (למשל קטעי רחוב באותו שם מאוחדים)
    for (const l of catalog.layers) {
      const fc = data[l.key];
      if (!fc) continue;
      for (const f of fc.features) {
        const p = f.properties;
        if (!p._nbIds.some(id => selected.has(id))) continue;
        const t = titleOf(l, p);
        const hay = `${t} ${p.pl_number || ''} ${p.tik_num || ''} ${p.tik || ''} ${p.address || ''} ${p.STREET || ''}`;
        if (!hay.includes(s)) continue;
        const k = l.key + '|' + t;
        if (seen.has(k)) { seen.get(k).n++; continue; }
        const r = { f, l, t, n: 1 };
        seen.set(k, r); out.push(r);
        if (out.length >= 60) return out;
      }
    }
    return out;
  }, [q, data, selected]);
  return html`
    <div class="sidebar-section">
      <h3>חיפוש</h3>
      <input class="input" placeholder="מספר תכנית, שם, מספר תיק, כתובת..." value=${q} onInput=${e => setQ(e.target.value)} />
      ${q.trim().length >= 2 ? html`<div class="search-results">
        ${results.length ? results.map(r => html`<div class="search-result" key=${r.f.id} onClick=${() => onPick(r.f, r.l)}>
          ${r.t}<div class="sr-sub">${r.l.title}${r.n > 1 ? ` (${r.n} קטעים)` : ''} ·${r.f.properties._nbIds.map(id => catalog.neighborhoods.find(n => n.id === id).name).join(', ')}</div></div>`)
          : html`<div class="note">אין תוצאות בשכבות הטעונות ובשכונות הנבחרות. החיפוש פועל על שכבות שהופעלו לפחות פעם אחת.</div>`}
      </div>` : null}
    </div>`;
}

function BasemapSection({ catalog, basemap, setBasemap, opacity, setOpacity, baseOpacity, setBaseOpacity }) {
  return html`
    <div class="sidebar-section">
      <h3>שקיפות שכבות</h3>
      <div class="slider-row">שקוף <input type="range" min="0.15" max="1" step="0.05" value=${opacity} onInput=${e => setOpacity(+e.target.value)} /> אטום <span>${Math.round(opacity * 100)}%</span></div>
      <h3 style=${{ marginTop: '14px' }}>מפת רקע</h3>
      ${catalog.basemaps.map(b => html`<label class="radio-row" key=${b.id}>
        <input type="radio" name="bm" checked=${basemap === b.id} onChange=${() => setBasemap(b.id)} /> ${b.title}
        ${b.note ? html`<span class="note">— ${b.note}</span>` : null}</label>`)}
      <h3 style=${{ marginTop: '14px' }}>שקיפות מפת רקע</h3>
      <div class="slider-row">שקוף <input type="range" min="0" max="1" step="0.05" value=${baseOpacity} onInput=${e => setBaseOpacity(+e.target.value)} /> אטום <span>${Math.round(baseOpacity * 100)}%</span></div>
    </div>`;
}

function StatusLegend({ onSources }) {
  return html`
    <div class="sidebar-section">
      <h3>אמינות המידע</h3>
      <div class="legend-status">
        ${['verified', 'official_unverified', 'missing'].map(k => html`<div key=${k}><span class=${'vbadge ' + k}>${STATUS_LABELS[k].icon} ${STATUS_LABELS[k].short}</span></div>`)}
      </div>
      <div class="note">כל פריט במערכת נשלף ממקור רשמי. בכל חלונית מידע מופיעים הגוף המפרסם, המאגר, תאריך העדכון וקישור לרשומה במקור.</div>
      <div class="btn-row"><button class="btn primary" onClick=${onSources}>מאגר המקורות</button></div>
    </div>`;
}

// ── כרטיס שכונה ───────────────────────────────────────────────────────────
function NeighborhoodCard({ nbId, catalog, stats, data, ensureLayer, onClose, onFocus, onPick, selected, setSelected }) {
  const nb = catalog.neighborhoods.find(n => n.id === nbId);
  const s = stats.stats[nbId];
  const [listKey, setListKey] = useState(null);
  useEffect(() => { if (listKey) ensureLayer(listKey); }, [listKey]);
  const layers = catalog.layers.filter(l => l.key !== 'plans_wide');
  const total = layers.reduce((t, l) => t + (s.layers[l.key] || 0), 0);
  const withData = layers.filter(l => s.layers[l.key] > 0);
  const without = layers.filter(l => !s.layers[l.key]);
  const pop = s.population2025;
  const cbsGis = catalog.layers.find(l => l.key === 'stat_areas');
  const listItems = listKey && data[listKey] ? data[listKey].features.filter(f => f.properties._nbIds.includes(nbId)) : null;
  const listLayer = listKey && catalog.layers.find(l => l.key === listKey);
  const kids = pop && pop.ageBands ? ['0_4', '5_9', '10_14', '15_19'].reduce((t, k) => t + pop.ageBands[k], 0) : null;
  const old = pop && pop.ageBands ? ['65_69', '70_74', '75_79', '80_84', '85_up'].reduce((t, k) => t + pop.ageBands[k], 0) : null;
  const Missing = () => html`<span class="vbadge missing">○ לא נמצא מידע רשמי זמין</span>`;
  return html`
    <div class="overlay" onClick=${e => { if (e.target.classList.contains('overlay')) onClose(); }}>
      <div class="modal" role="dialog" aria-label=${'כרטיס שכונה: ' + nb.name}>
        <div class="modal-header" style=${{ borderBottomColor: nb.color }}>
          <span class="swatch" style=${{ background: nb.color, width: '16px', height: '16px' }}></span>
          <h2>${nb.name} <span class="sub">${nb.officialName !== nb.name ? `· בשכבה הרשמית: "${nb.officialName}"` : ''} · קוד שכונה ${nb.code}</span></h2>
          <button class="modal-close" onClick=${onClose} aria-label="סגור">×</button>
        </div>
        <div class="modal-body">
          <div class="modal-actions">
            <button class="btn primary" onClick=${() => onFocus(nbId)}>התמקד במפה</button>
            <button class="btn" onClick=${() => { setSelected(new Set([nbId])); onFocus(nbId); }}>הצג רק שכונה זו</button>
            ${!selected.has(nbId) ? html`<button class="btn" onClick=${() => { const x = new Set(selected); x.add(nbId); setSelected(x); }}>הוסף לבחירה</button>` : null}
          </div>
          <div class="kpis">
            <div class="kpi"><div class="k-label">שטח השכונה</div><div class="k-value">${fmtNum(s.areaDunam)} דונם</div><div class="k-src">מחושב מגבול השכונה הרשמי (עיריית ירושלים)</div></div>
            <div class="kpi"><div class="k-label">פריטי מידע בשכונה</div><div class="k-value">${fmtNum(total)}</div><div class="k-src">ב-${withData.length} שכבות; פריט חוצה-גבול נספר בכל שכונה</div></div>
            <div class="kpi"><div class="k-label">אוכלוסייה 2025</div><div class="k-value">${pop && pop.popTotal != null ? fmtNum(pop.popTotal) : html`<${Missing} />`}</div><div class="k-src">למ"ס — סכום אזורים סטטיסטיים שרובם בשכונה</div></div>
            <div class="kpi"><div class="k-label">מבנים (מיפוי 2022)</div><div class="k-value">${s.buildings2022 ? fmtNum(s.buildings2022.count) : html`<${Missing} />`}</div><div class="k-src">עיריית ירושלים — מבנים שרובם בשכונה</div></div>
            <div class="kpi"><div class="k-label">דירות (מיפוי מבנים 2022)</div><div class="k-value">${s.buildings2022 && s.buildings2022.withApartmentData ? fmtNum(s.buildings2022.apartments) : html`<${Missing} />`}</div><div class="k-src">${s.buildings2022 && s.buildings2022.withApartmentData ? `נתון דירות קיים ל-${fmtNum(s.buildings2022.withApartmentData)} מבנים בלבד` : 'שדה מספר הדירות ריק בשכבה הרשמית לשכונה זו'}</div></div>
          </div>

          <div class="card-section-title">אוכלוסייה (הלשכה המרכזית לסטטיסטיקה)</div>
          ${pop && pop.popTotal != null ? html`
            <div class="kpis">
              <div class="kpi"><div class="k-label">גברים / נשים</div><div class="k-value">${fmtNum(pop.male)} / ${fmtNum(pop.female)}</div></div>
              <div class="kpi"><div class="k-label">גילאי 0–19</div><div class="k-value">${fmtNum(kids)}</div><div class="k-src">${Math.round(kids / pop.popTotal * 100)}%</div></div>
              <div class="kpi"><div class="k-label">גילאי 65+</div><div class="k-value">${fmtNum(old)}</div><div class="k-src">${Math.round(old / pop.popTotal * 100)}%</div></div>
              ${pop.census2022 ? html`<div class="kpi"><div class="k-label">משקי בית (מפקד 2022)</div><div class="k-value">${fmtNum(pop.census2022.hhTotal)}</div><div class="k-src">ערכים מעוגלים כפי שפורסמו</div></div>` : null}
            </div>` : html`<div class="note"><${Missing} /> — לא נמצאו נתוני אוכלוסייה רשמיים לאזורים הסטטיסטיים שבשכונה.</div>`}
          <table class="tbl">
            <thead><tr><th>אזור סטטיסטי</th><th>חלק האזור בשכונה</th><th>תושבים 2025</th><th>שימוש עיקרי</th><th>מפקד 2022</th></tr></thead>
            <tbody>
              ${pop ? pop.statAreas.map(a => html`<tr key=${a.area}><td>${a.area}</td><td class="num">${Math.round(a.share * 100)}%</td><td class="num">${a.pop != null ? fmtNum(a.pop) : html`<span class="missing">לא פורסם</span>`}</td><td>${a.func || ''}</td><td>${a.census2022 ? '✔' : html`<span class="missing">אין</span>`}</td></tr>`) : null}
            </tbody>
          </table>
          ${pop && pop.partialAreas.length ? html`<div class="note">אזורים שרק חלק קטן מהם (פחות מ-50%) בתוך השכונה ואינם נכללים בסכום: ${pop.partialAreas.map(a => `${a.area} (${Math.max(1, Math.round(a.share * 100))}%)`).join(', ')}. אין חלוקה יחסית של אוכלוסייה — אין לכך בסיס רשמי.</div>` : null}
          <div class="note">מקור: ${cbsGis ? cbsGis.officialLayerName : ''} — <a href="https://www.cbs.gov.il/he/publications/Pages/2022/%D7%A7%D7%98%D7%9C%D7%95%D7%92.aspx" target="_blank" rel="noopener">קטלוג תוצרי ממ"ג, הלמ"ס</a>; מפקד 2022 — <a href="https://data.gov.il/dataset/2022" target="_blank" rel="noopener">data.gov.il</a>.</div>

          <div class="card-section-title">חלוקה לפי שכבות מידע</div>
          <table class="tbl">
            <thead><tr><th>שכבה</th><th>קטגוריה</th><th>פריטים</th><th></th></tr></thead>
            <tbody>
              ${withData.map(l => html`<tr key=${l.key} class="clickable" onClick=${() => setListKey(l.key)}>
                <td><${Swatch} layer=${l} /> ${l.title}</td><td>${(catalog.categories.find(c => c.id === l.category) || {}).title}</td>
                <td class="num">${fmtNum(s.layers[l.key])}</td><td><button class="linkbtn">הצג פריטים</button></td></tr>`)}
            </tbody>
          </table>
          ${listKey ? html`
            <div class="card-section-title">${listLayer.title} — ${nb.name} ${listItems ? `(${fmtNum(listItems.length)})` : '…'}</div>
            <div class="items-list"><table class="tbl"><tbody>
              ${listItems ? listItems.slice(0, 500).map(f => html`<tr key=${f.id} class="clickable" onClick=${() => onPick(f, listLayer)}>
                <td>${titleOf(listLayer, f.properties)}</td>
                <td>${f.properties._nbIds.length > 1 ? html`<span title="חוצה שכונות">⚠ ${Math.round((f.properties._nb[nbId] || 0) * 100)}%</span>` : ''}</td>
                <td><span class=${'vbadge ' + f.properties._status}>${STATUS_LABELS[f.properties._status].icon}</span></td></tr>`) : null}
            </tbody></table></div>
            ${listItems && listItems.length > 500 ? html`<div class="note">מוצגים 500 הראשונים מתוך ${fmtNum(listItems.length)}.</div>` : null}` : null}
          <div class="card-section-title">שכבות ללא מידע בשכונה</div>
          <div class="note">${without.map(l => l.title).join(' · ')}</div>
          <div class="note"><span class="vbadge missing">○ לא נמצא מידע רשמי זמין</span> — השכבות הרשמיות נבדקו ואינן מכילות פריטים בתחום השכונה.</div>
        </div>
      </div>
    </div>`;
}

function SourcesModal({ sources, catalog, onClose }) {
  return html`
    <div class="overlay" onClick=${e => { if (e.target.classList.contains('overlay')) onClose(); }}>
      <div class="modal">
        <div class="modal-header"><h2>מאגר המקורות <span class="sub">· נאסף ${fmtDate(sources.fetchedAt)}</span></h2><button class="modal-close" onClick=${onClose}>×</button></div>
        <div class="modal-body">
          <div class="note" style=${{ marginBottom: '10px' }}>כל המידע במערכת מבוסס על מקורות של גופים ציבוריים בלבד. מפת הרקע OpenStreetMap (אופציונלית) היא רקע חזותי בלבד ואינה מקור מידע.</div>
          <table class="tbl">
            <thead><tr><th>גוף מפרסם</th><th>מאגר / שכבה</th><th>עדכון במקור</th><th>שימוש</th><th>קישור</th></tr></thead>
            <tbody>${sources.datasets.map(d => html`<tr key=${d.id}>
              <td>${d.publisher}</td><td>${d.dataset}<div class="note" style=${{ marginTop: 0 }}>${d.system}</div></td>
              <td>${d.layerLastEditDate ? fmtDate(d.layerLastEditDate) : d.publishedDate ? fmtDate(d.publishedDate) : html`<span class="missing">לא פורסם</span>`}</td>
              <td>${d.usedBy.map(k => (catalog.layers.find(l => l.key === k) || { title: k === 'neighborhoods' ? 'גבולות שכונות' : k === 'neighborhood_card' ? 'כרטיס שכונה' : k }).title).join(', ')}</td>
              <td><a href=${d.url} target="_blank" rel="noopener">↗ מקור</a></td></tr>`)}</tbody>
          </table>
        </div>
      </div>
    </div>`;
}

// ── אפליקציה ──────────────────────────────────────────────────────────────
function App({ catalog, stats, sources, neighborhoods }) {
  const initial = useMemo(readHash, []);
  const allNb = catalog.neighborhoods.map(n => n.id);
  const defaultLayers = catalog.layers.filter(l => l.defaultOn && l.available).map(l => l.key);
  const [selectedNbs, setSelectedNbs] = useState(() => new Set(initial.nb ? initial.nb.filter(id => allNb.includes(id)) : allNb));
  const [active, setActive] = useState(() => new Set(initial.layers ? initial.layers.filter(k => catalog.layers.some(l => l.key === k && l.available)) : defaultLayers));
  const [filters, setFilters] = useState({});
  const [data, setData] = useState({});
  const [loading, setLoading] = useState(new Set());
  const [opacity, setOpacity] = useState(0.85);
  const [baseOpacity, setBaseOpacity] = useState(1);
  const [basemap, setBasemapState] = useState(initial.base && catalog.basemaps.some(b => b.id === initial.base) ? initial.base : catalog.basemaps[0].id);
  const [colorByNb, setColorByNb] = useState(false);
  const [mask, setMask] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(!isMobile());
  const [cardNb, setCardNb] = useState(null);
  const [showSources, setShowSources] = useState(false);
  const [error, setError] = useState(null);
  const mapEl = useRef(null);
  const mgr = useRef(null);
  const viewRef = useRef(initial.view);
  const pending = useRef(new Map());

  const ensureLayer = useCallback(key => {
    const l = catalog.layers.find(x => x.key === key);
    if (!l || !l.available) return Promise.resolve(null);
    if (pending.current.has(key)) return pending.current.get(key);
    setLoading(s => new Set(s).add(key));
    const p = getJson('data/' + l.file).then(fc => {
      setData(d => ({ ...d, [key]: fc }));
      return fc;
    }).catch(e => { setError(`שגיאה בטעינת השכבה ${l.title}: ${e.message}`); pending.current.delete(key); return null; })
      .finally(() => setLoading(s => { const x = new Set(s); x.delete(key); return x; }));
    pending.current.set(key, p);
    return p;
  }, [catalog]);

  useEffect(() => { active.forEach(k => ensureLayer(k)); }, [active]);

  // יצירת המפה
  useEffect(() => {
    const ctx = { nbById: Object.fromEntries(catalog.neighborhoods.map(n => [n.id, n])), sources: sources.sources, fetchedAt: catalog.fetchedAt, cbsFields: catalog.cbsFields, freshness: catalog.freshness };
    mgr.current = new MapManager(mapEl.current, {
      catalog, neighborhoods, ctx,
      onNbClick: id => setCardNb(id),
      onStatus: ev => { if (ev.type === 'view') { viewRef.current = { lat: ev.center.lat, lng: ev.center.lng, z: ev.zoom }; writeHash(); } }
    });
    const v = initial.view;
    mgr.current.setBasemap(basemap, null);
    if (v) mgr.current.map.setView([v.lat, v.lng], v.z);
    else if (initial.nb) mgr.current.fitSelected(selectedNbs);
  }, []);

  const firstRender = useRef(true);
  const prevSel = useRef(selectedNbs);
  useEffect(() => {
    if (!mgr.current) return;
    const selChanged = prevSel.current !== selectedNbs;
    prevSel.current = selectedNbs;
    mgr.current.render({ selectedNbs, active, filters, data, opacity, baseOpacity, colorByNb, mask }, { refit: selChanged && !firstRender.current && selectedNbs.size > 0 });
    firstRender.current = false;
    writeHash();
  }, [selectedNbs, active, filters, data, opacity, baseOpacity, colorByNb, mask]);

  useEffect(() => { setTimeout(() => mgr.current && mgr.current.invalidate(), 320); }, [sidebarOpen]);

  function writeHash() {
    const h = new URLSearchParams();
    h.set('nb', [...selectedNbsRef.current].join(','));
    h.set('layers', [...activeRef.current].join(','));
    h.set('base', basemapRef.current);
    const v = viewRef.current;
    if (v) { h.set('z', v.z); h.set('lat', v.lat.toFixed(5)); h.set('lng', v.lng.toFixed(5)); }
    history.replaceState(null, '', '#' + h.toString().replace(/%2C/g, ','));
  }
  const selectedNbsRef = useRef(selectedNbs); selectedNbsRef.current = selectedNbs;
  const activeRef = useRef(active); activeRef.current = active;
  const basemapRef = useRef(basemap); basemapRef.current = basemap;

  const setBasemap = id => { setBasemapState(id); basemapRef.current = id; mgr.current.setBasemap(id); writeHash(); };
  const toggleLayer = key => setActive(s => { const x = new Set(s); x.has(key) ? x.delete(key) : x.add(key); return x; });
  const setFilter = (key, field, excluded) => setFilters(f => ({ ...f, [key]: { ...(f[key] || {}), [field]: excluded } }));
  const setAll = mode => {
    if (mode === 'none') setActive(new Set());
    else if (mode === 'reset') { setActive(new Set(defaultLayers)); setFilters({}); setSelectedNbs(new Set(allNb)); setOpacity(0.85); setColorByNb(false); mgr.current.fitSelected(new Set(allNb)); }
    else setActive(new Set(catalog.layers.filter(l => l.available && !l.heavy && l.category !== 'hidden').map(l => l.key)));
  };

  // ספירת פריטים מוצגים לכל שכבה טעונה
  const counts = useMemo(() => {
    const c = {};
    for (const l of catalog.layers) {
      const fc = data[l.key];
      if (!fc || !mgr.current) continue;
      c[l.key] = fc.features.reduce((t, f) => t + (mgr.current.visible(f, l.key, { selectedNbs, filters }) ? 1 : 0), 0);
    }
    return c;
  }, [data, selectedNbs, filters]);

  const pick = async (f, l) => {
    if (!active.has(l.key)) setActive(s => new Set(s).add(l.key));
    if (!f.properties._nbIds.some(id => selectedNbs.has(id))) setSelectedNbs(s => { const x = new Set(s); f.properties._nbIds.forEach(id => x.add(id)); return x; });
    // מסנני תוכן שמסתירים את הפריט — מתבטלים כדי שיוצג
    if (filters[l.key]) setFilters(fl => ({ ...fl, [l.key]: {} }));
    setCardNb(null);
    if (isMobile()) setSidebarOpen(false);
    setTimeout(() => mgr.current.focusFeature(f, l), 120);
  };

  const shownTotal = Object.entries(counts).filter(([k]) => active.has(k)).reduce((t, [, v]) => t + v, 0);

  return html`
    <aside class=${'sidebar' + (sidebarOpen ? '' : ' collapsed')} aria-label="סרגל צד">
      <div class="sidebar-header">
        <h1>אורנים</h1>
        <p>מערכת מידע גאוגרפית · חמש שכונות בירושלים</p>
      </div>
      <${NeighborhoodFilter} catalog=${catalog} stats=${stats} selected=${selectedNbs} setSelected=${setSelectedNbs} onCard=${setCardNb}
        colorByNb=${colorByNb} setColorByNb=${setColorByNb} mask=${mask} setMask=${setMask} />
      <${SearchSection} catalog=${catalog} data=${data} selected=${selectedNbs} onPick=${pick} ensureLayer=${ensureLayer} />
      <${LayersPanel} catalog=${catalog} active=${active} toggleLayer=${toggleLayer} counts=${counts} filters=${filters} setFilter=${setFilter} data=${data} loading=${loading} setAll=${setAll} />
      <${BasemapSection} catalog=${catalog} basemap=${basemap} setBasemap=${setBasemap} opacity=${opacity} setOpacity=${setOpacity} baseOpacity=${baseOpacity} setBaseOpacity=${setBaseOpacity} />
      <${StatusLegend} onSources=${() => setShowSources(true)} />
      <div class="sidebar-footer">
        נתונים נאספו ב-${fmtDate(catalog.fetchedAt)} ממקורות רשמיים: עיריית ירושלים (GIS), מינהל התכנון (Xplan), הלשכה המרכזית לסטטיסטיקה.
        עיצוב וממשק בהשראת <a href="https://hirschhornor-glitch.github.io/oranim-map/" target="_blank" rel="noopener">אורנים — כלי תכנון עירוני</a>.
      </div>
    </aside>
    <main class="map-container">
      <div id="map" ref=${mapEl}></div>
      <button class="toggle-btn" onClick=${() => setSidebarOpen(o => !o)} aria-label=${sidebarOpen ? 'סגור סרגל צד' : 'פתח סרגל צד'}>${sidebarOpen ? '›' : '☰'}</button>
      ${loading.size ? html`<div class="map-loading">טוען ${[...loading].map(k => catalog.layers.find(l => l.key === k).title).join(', ')}…</div>` : null}
      <div class="map-status">
        ${selectedNbs.size === 0 ? 'לא נבחרה שכונה — סמן שכונה אחת או יותר בסרגל הצד'
          : `${[...selectedNbs].map(id => catalog.neighborhoods.find(n => n.id === id).name).join(' · ')} — ${fmtNum(shownTotal)} פריטים מוצגים ב-${active.size} שכבות`}
      </div>
      ${error ? html`<div class="map-loading" style=${{ top: '50px', borderColor: '#f9a825' }} onClick=${() => setError(null)}>${error} ✕</div>` : null}
    </main>
    ${cardNb ? html`<${NeighborhoodCard} nbId=${cardNb} catalog=${catalog} stats=${stats} data=${data} ensureLayer=${ensureLayer}
      onClose=${() => setCardNb(null)} onFocus=${id => { setCardNb(null); mgr.current.fitNb(id); }} onPick=${pick} selected=${selectedNbs} setSelected=${setSelectedNbs} />` : null}
    ${showSources ? html`<${SourcesModal} sources=${sources} catalog=${catalog} onClose=${() => setShowSources(false)} />` : null}
  `;
}

// ── אתחול ─────────────────────────────────────────────────────────────────
(async () => {
  const root = ReactDOM.createRoot(document.getElementById('root'));
  try {
    const [catalog, stats, sources, neighborhoods] = await Promise.all([
      getJson('data/catalog.json'), getJson('data/neighborhood_stats.json'), getJson('data/sources.json'), getJson('data/neighborhoods.geojson')]);
    root.render(html`<${App} catalog=${catalog} stats=${stats} sources=${sources} neighborhoods=${neighborhoods} />`);
  } catch (e) {
    document.getElementById('root').innerHTML = `<div style="padding:30px;color:#fff">שגיאה בטעינת מאגר הנתונים: ${esc(e.message)}<br>יש להריץ את האתר דרך שרת (npm run serve) ולא כקובץ מקומי.</div>`;
  }
})();
