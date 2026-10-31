// חלוניות מידע (Leaflet popups) — מבנה HTML כמו באתר המקורי (.popup-header / .popup-body / .popup-row / .popup-pair)
// לכל סוג פריט תבנית משלו: plan, landuse, permit, education, shavaz, stat, generic.
import { featureColor, STATUS_LABELS } from './styles.js';

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('he-IL', { maximumFractionDigits: 2 });
export const fmtNum = v => (v === null || v === undefined || v === '' || isNaN(Number(v))) ? esc(v) : nf.format(Number(v));
export const fmtDate = iso => { if (!iso) return ''; const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso); return m ? `${m[3]}/${m[2]}/${m[1]}` : esc(iso); };
const fmt = (v, kind) => kind === 'date' ? fmtDate(v) : kind === 'num' ? fmtNum(v) : esc(v);
const has = v => v !== null && v !== undefined && v !== '' && !(typeof v === 'number' && isNaN(v));

function row(label, value, multiline) {
  return `<div class="popup-row${multiline ? ' multiline' : ''}"><span class="popup-row-label">${esc(label)}</span><span class="popup-row-value">${value}</span></div>`;
}
function rows(p, fields) {
  return fields.filter(([k]) => has(p[k])).map(([k, label, kind]) => row(label, fmt(p[k], kind), String(p[k]).length > 42)).join('');
}
function pair(items) {
  const xs = items.filter(i => has(i[1]));
  if (!xs.length) return '';
  return `<div class="popup-pair">${xs.map(([l, v]) => `<div class="popup-pair-item"><span class="popup-pair-label">${esc(l)}</span><span class="popup-pair-value">${fmtNum(v)}</span></div>`).join('')}</div>`;
}
function header({ title, subtitle, subtitleHe, kicker, badges = '', bg, border }) {
  const style = bg ? ` style="background:${bg};${border ? `border-bottom-color:${border}` : ''}"` : '';
  return `<div class="popup-header"${style}>
    ${kicker ? `<div class="popup-kicker">${esc(kicker)}</div>` : ''}
    <div class="popup-header-title">${esc(title || '—')}</div>
    ${subtitle ? `<div class="popup-header-subtitle${subtitleHe ? ' he' : ''}">${esc(subtitle)}</div>` : ''}
    ${badges ? `<div class="popup-badges">${badges}</div>` : ''}
  </div>`;
}

// שיוך לשכונות (לפי גאומטריה) + חלק יחסי לפריט חוצה-גבול
function nbChips(p, ctx) {
  const ids = p._nbIds || [];
  if (!ids.length) return '';
  const chips = ids.map(id => {
    const nb = ctx.nbById[id];
    const share = p._nb[id];
    const pct = ids.length > 1 ? ` · ${share < 0.01 ? '<1' : Math.round(share * 100)}%` : '';
    return `<span class="nb-chip" style="background:${nb.color}">${esc(nb.name)}${pct}</span>`;
  }).join('');
  const cross = ids.length > 1 ? `<div class="nb-cross">⚠ הפריט חוצה גבולות שכונות — האחוז הוא החלק המשוער של הפריט בכל שכונה</div>` : '';
  return `<div class="nb-chips">${chips}</div>${cross}`;
}

// תיבת מקור ואימות — בכל חלונית
function sourceBox(p, layer, ctx, extraLinks = '') {
  const st = STATUS_LABELS[p._status] || STATUS_LABELS.official_unverified;
  const src = ctx.sources[layer.source] || {};
  const oid = layer.oidField && p[layer.oidField];
  // שרת מינהל התכנון אינו מגיש פורמט HTML — שם מוצגת הרשומה כ-JSON קריא
  const recordFmt = layer.source === 'iplan_xplan' ? 'pjson&returnGeometry=false' : 'html';
  const recordUrl = layer.arcgis && oid != null ? `${layer.url}/query?objectIds=${encodeURIComponent(oid)}&outFields=*&f=${recordFmt}` : null;
  const stale = p._status !== 'verified' && p._statusDate && !layer.historical;
  const dateLine = p._statusDate
    ? `<div>תאריך עדכון במקור: <b>${fmtDate(p._statusDate)}</b>${layer.layerLastEditDate && p._statusDate === layer.layerLastEditDate ? ' (עדכון השכבה)' : ''}${stale ? ` — לפני חלון העדכניות (${ctx.freshness.months} חודשים)` : ''}${layer.historical ? ' — שכבה היסטורית' : ''}</div>`
    : `<div>תאריך עדכון: <b>לא פורסם במקור</b></div>`;
  return `<div class="src-box">
    <div style="margin-bottom:4px"><span class="vbadge ${p._status}">${st.icon} ${esc(st.label)}</span></div>
    <div>מקור: <b>${esc(src.publisher)}</b></div>
    <div>מאגר: ${esc(src.name)} — שכבה: <b>${esc(layer.officialLayerName || layer.title)}</b></div>
    ${dateLine}
    <div>נאסף: ${fmtDate(ctx.fetchedAt)}${oid != null ? ` · מזהה רשומה: <span dir="ltr">${esc(oid)}</span>` : ''}</div>
    <div style="margin-top:3px">${recordUrl ? `<a href="${recordUrl}" target="_blank" rel="noopener">↗ הרשומה במקור הרשמי</a> · ` : ''}<a href="${esc(layer.url)}" target="_blank" rel="noopener">↗ ${layer.arcgis ? 'השכבה במקור' : 'קובץ המקור'}</a>${extraLinks}</div>
  </div>`;
}

function footerLinks(p, layer) {
  if (!layer.link) return '';
  let href = null;
  if (layer.link.field && p[layer.link.field]) href = p[layer.link.field];
  else if (layer.link.template) {
    let ok = true;
    href = layer.link.template.replace(/\{(\w+)\}/g, (_, k) => { if (!has(p[k])) ok = false; return encodeURIComponent(p[k] ?? ''); });
    if (!ok) href = null;
  }
  return href ? `<div class="popup-footer"><a class="popup-btn" href="${esc(href)}" target="_blank" rel="noopener">${esc(layer.link.label)}</a></div>` : '';
}

const titleOf = (layer, p) => {
  const pp = layer.popup || {};
  if (pp.titleTemplate) return pp.titleTemplate.replace(/\{(\w+)\}/g, (_, k) => p[k] ?? '').trim() || layer.title;
  if (pp.title && has(p[pp.title])) return (pp.titlePrefix || '') + p[pp.title];
  const firstText = Object.entries(p).find(([k, v]) => !k.startsWith('_') && typeof v === 'string' && /[֐-׿]/.test(v));
  return firstText ? firstText[1] : layer.title;
};
export { titleOf };

// ── תכנית (Xplan) — במבנה חלונית התב"ע המקורית ─────────────────────────
function planPopup(p, layer, ctx) {
  const color = featureColor(layer, p);
  const badge = `<span class="popup-status-badge" style="background:${color}33;color:#fff;border:1px solid ${color}">${esc(p.internet_short_status || p.station_desc || 'סטטוס לא ידוע')}</span>`
    + (p.last_update_date ? `<span class="popup-date">עודכן ${fmtDate(p.last_update_date)}</span>` : '');
  const sub = [p.pl_number, p.entity_subtype_desc].filter(Boolean).join(' · ');
  const quant = [
    ['יח"ד', [['שינוי ביח"ד', p.quantity_delta_120], ['מגורים מאושר (יח"ד)', p.pq_authorised_quantity_120]]],
    ['מבני ציבור (מ"ר)', [['שינוי בשטח', p.quantity_delta_80], ['מוצע', p.pq_detailed_plan_80]]],
    ['מסחר ותעסוקה (מ"ר)', [['שינוי מסחר', p.quantity_delta_75], ['שינוי תעסוקה', p.quantity_delta_60]]],
    ['דיור (מ"ר)', [['שינוי שטח דיור', p.quantity_delta_125]]],
    ['מלונאות', [['שינוי (מ"ר)', p.quantity_delta_105], ['חדרים מוצע', p.pq_detailed_plan_105]]],
    ['דיור מיוחד', [['שינוי יח\'', p.quantity_delta_110], ['מוצע יח"ד', p.pq_detailed_plan_110]]],
  ].map(([t, items]) => {
    const nz = items.filter(([, v]) => has(v) && Number(v) !== 0);
    return nz.length ? `<div class="popup-section-title">${t}</div>${pair(nz)}` : '';
  }).join('');
  const dates = rows(p, [
    ['receiving_date', 'קבלת התכנית', 'date'], ['date_saf', 'עמידה בתנאי סף', 'date'], ['depositing_date', 'דיון בהפקדה', 'date'],
    ['pl_date_advertise', 'פרסום בעיתונים', 'date'], ['pl_rejection_date', 'מועד אחרון להתנגדויות', 'date'],
    ['pl_date7', 'דיון באישור', 'date'], ['pl_date_8', 'פרסום ברשומות', 'date'],
  ]);
  const objectives = has(p.pl_objectives) ? String(p.pl_objectives).split('^').map(s => s.trim()).filter(Boolean).join('\n\n') : '';
  const details = `
    ${objectives ? `<details class="popup-details" open><summary>מטרות התכנית</summary><div class="popup-prog-text">${esc(objectives)}</div></details>` : ''}
    <details class="popup-details"><summary>פרטים תכנוניים</summary>${rows(p, [
      ['pl_area_dunam', 'שטח תכנית (דונם)', 'num'], ['ja_concat', 'ועדת תכנון'], ['plan_charactor_name', 'סוג היתר שניתן להוציא'],
      ['pl_landuse_string', 'סוגי ייעוד קרקע'], ['station_desc', 'תיאור סטטוס'], ['plan_county_name', 'יישוב'], ['district_name', 'מחוז'],
      ['pl_order_print_version', 'גרסת הוראות'], ['pl_tasrit_prn_version', 'גרסת תשריט'], ['mp_id', 'מזהה תכנית (מבא"ת)']])}</details>
    ${dates ? `<details class="popup-details"><summary>מועדים</summary>${dates}</details>` : ''}`;
  return {
    className: 'plan-popup',
    html: header({ title: p.pl_name, subtitle: sub, badges: badge, bg: `linear-gradient(135deg, color-mix(in srgb, ${color} 45%, #000), #0f3460)`, border: color })
      + nbChips(p, ctx)
      + `<div class="popup-body">${quant || '<div class="popup-prog-text" style="text-align:center">אין בתכנית נתוני כמויות (טבלה 5) במקור</div>'}${details}</div>`
      + footerLinks(p, layer) + sourceBox(p, layer, ctx)
  };
}

function landusePopup(p, layer, ctx) {
  const color = featureColor(layer, p);
  const planLink = p.mp_id ? ` · <a href="https://mavat.iplan.gov.il/SV4/1/${encodeURIComponent(p.mp_id)}/310" target="_blank" rel="noopener">↗ התכנית במבא"ת</a>` : '';
  return {
    className: 'landuse-popup',
    html: header({ kicker: 'ייעוד קרקע', title: p.mavat_name || 'ייעוד לא ידוע', subtitle: p.pl_number, bg: `linear-gradient(135deg, color-mix(in srgb, ${color} 55%, #000), #0f3460)`, border: color })
      + nbChips(p, ctx) + `<div class="popup-body">${rows(p, layer.popup.fields)}</div>` + sourceBox(p, layer, ctx, planLink)
  };
}

function permitPopup(p, layer, ctx) {
  return {
    className: 'permit-popup',
    html: header({ kicker: 'תיק רישוי / פיקוח בנייה', title: p.tik_num, bg: 'linear-gradient(135deg, #0D47A1, #1976D2)', border: '#5DADE2' })
      + nbChips(p, ctx)
      + `<div class="popup-body"><div class="popup-prog-text">השכבה הרשמית כוללת את מספר התיק ומיקומו בלבד. פרטי הבקשה (מבקש, מהות, שלב, החלטות) מוצגים במערכת המידע ההנדסי של עיריית ירושלים.</div></div>`
      + footerLinks(p, layer) + sourceBox(p, layer, ctx)
  };
}

function statPopup(p, layer, ctx) {
  const ages = ['0_4', '5_9', '10_14', '15_19'].reduce((t, k) => t + (Number(p['age_' + k]) || 0), 0);
  const old = ['65_69', '70_74', '75_79', '80_84', '85_up'].reduce((t, k) => t + (Number(p['age_' + k]) || 0), 0);
  const pop = Number(p.Pop_Total);
  const popSection = has(p.Pop_Total)
    ? `<div class="popup-section-title">אוכלוסייה 2025 (למ"ס)</div>${pair([['תושבים', p.Pop_Total], ['גברים', p.Male_Total], ['נשים', p.Female_Total]])}
       ${pop ? pair([['גילאי 0–19', ages], ['גילאי 65+', old]]) : ''}`
    : `<div class="popup-section-title">אוכלוסייה 2025 (למ"ס)</div><div class="popup-prog-text" style="text-align:center"><span class="vbadge missing">○ לא נמצא מידע רשמי זמין</span></div>`;
  const census = p._cbs
    ? `<details class="popup-details"><summary>מפקד 2022 — נתונים נבחרים</summary>${ctx.cbsFields.filter(([k]) => has(p._cbs[k])).map(([k, l, kind]) => row(l, fmt(p._cbs[k], kind))).join('')}</details>`
    : `<div class="popup-prog-text">מפקד 2022: <span class="vbadge missing">○ לא נמצא מידע רשמי זמין לאזור זה</span></div>`;
  const cbsSrc = ctx.sources.cbs_census2022;
  const extra = p._cbs ? ` · <a href="${esc(cbsSrc.pageUrl)}" target="_blank" rel="noopener">↗ טבלת מפקד 2022 (data.gov.il)</a>` : '';
  return {
    className: 'stat-popup',
    html: header({ kicker: 'אזור סטטיסטי (חלוקת 2022)', title: `אזור סטטיסטי ${p.STAT22}`, subtitle: [p.Main_Function_Txt, p.Religion_yishuv_Txt].filter(Boolean).join(' · '), subtitleHe: true, bg: 'linear-gradient(135deg, #4527a0, #0f3460)', border: '#9575cd' })
      + nbChips(p, ctx) + `<div class="popup-body">${popSection}${census}</div>` + sourceBox(p, layer, ctx, extra)
  };
}

function genericPopup(p, layer, ctx, opts = {}) {
  const pp = layer.popup || {};
  const color = featureColor(layer, p);
  const fields = pp.fields && pp.fields.length ? pp.fields
    : Object.keys(p).filter(k => !k.startsWith('_') && !/^(OBJECTID|objectid|X|Y|X_1|Y_1|CordX|CordY|centerX|centerY)$/.test(k)).map(k => [k, (layer.fieldAliases || {})[k] || k]);
  const body = rows(p, fields.filter(([k]) => k !== pp.title || pp.titlePrefix));
  return {
    className: opts.className || 'generic-popup',
    html: header({ kicker: layer.title, title: titleOf(layer, p), subtitle: pp.subtitle && p[pp.subtitle] && p[pp.subtitle] !== titleOf(layer, p) ? p[pp.subtitle] : '',
        subtitleHe: pp.subtitle && /[֐-׿]/.test(String(p[pp.subtitle] || '')),
        bg: opts.bg || `linear-gradient(135deg, color-mix(in srgb, ${color} 55%, #000), #0f3460)`, border: opts.border || color })
      + nbChips(p, ctx) + `<div class="popup-body">${body || '<div class="popup-prog-text" style="text-align:center">אין שדות נוספים ברשומה הרשמית</div>'}</div>`
      + footerLinks(p, layer) + sourceBox(p, layer, ctx)
  };
}

export function buildPopup(feature, layer, ctx) {
  const p = feature.properties;
  const kind = (layer.popup || {}).kind;
  let out;
  if (kind === 'plan') out = planPopup(p, layer, ctx);
  else if (kind === 'landuse') out = landusePopup(p, layer, ctx);
  else if (kind === 'permit') out = permitPopup(p, layer, ctx);
  else if (kind === 'stat') out = statPopup(p, layer, ctx);
  else if (kind === 'shavaz') out = genericPopup(p, layer, ctx, { className: 'shavaz-popup', bg: 'linear-gradient(135deg, #5C2E0A, #8B4513)', border: '#c4956a' });
  else if (kind === 'education') out = genericPopup(p, layer, ctx, { className: 'edu-popup', bg: 'linear-gradient(135deg, #0d47a1, #0f3460)', border: '#64b5f6' });
  else out = genericPopup(p, layer, ctx);
  return { html: `<div class="popup-scroll">${out.html}</div>`, className: out.className };
}
