// צבעים וסגנונות תצוגה — נגזרים מ-catalog.json (שדה style של כל שכבה)

// צבעי ייעודי קרקע — לפי מילות מפתח בשם הייעוד (קונבנציית צבעי נוהל מבא"ת)
const LANDUSE_RULES = [
  // הפניות לתכנית אחרת / שטח שהתכנית אינה חלה עליו — אינם ייעוד בפועל: קו מתאר בלבד, ללא מילוי
  [/עפ"י תכנית מאושרת אחרת|אינה חלה|לתכנון בעתיד/, 'none'],
  [/בית עלמין|קברות/, '#a1887f'],
  [/יער|שמורה|נחל|גן לאומי/, '#2e7d32'],
  [/שטח פרטי פתוח/, '#a5d6a7'],
  [/^שטחים פתוחים ומבנים/, '#9ccc65'],
  [/ספורט/, '#66bb6a'],
  [/שטח ציבורי פתוח|שצ"פ|פארק|גן ציבורי|ירוק|שטחים פתוחים|שטח פתוח|טיילת/, '#7cc36b'],
  [/חקלא/, '#c5e1a5'],
  [/מגורים.*(מסחר|תעסוקה|משרד|ציבור|תיירות)|מעורב/, '#f4a460'],
  [/מבנים ומוסדות ציבור|מוסדות ציבור|מבני ציבור|ציבור/, '#c8875a'],
  [/ככר|כיכר/, '#d7ccc8'],
  [/דיור מיוחד/, '#ffcc80'],
  [/מגורים/, '#ffe066'],
  [/מלונאות|תיירות|אכסון|מלון/, '#ff8a65'],
  [/תעשי/, '#9575cd'],
  [/מסחר|תעסוקה|משרד/, '#b39ddb'],
  [/מתקנים הנדסיים|תשתית|הנדסי/, '#90a4ae'],
  [/דרך מוצעת|דרך מתוכננת/, '#e53935'],
  [/דרך|רחוב|חני|מסילה|תחבורה|דרכים|שביל|תדלוק/, '#ef9a9a'],
];
export function landuseColor(name) {
  const s = String(name || '');
  for (const [re, c] of LANDUSE_RULES) if (re.test(s)) return c;
  return '#bdbdbd';
}

export function featureColor(layer, props) {
  const st = layer.style || {};
  const cb = st.colorBy;
  if (cb) {
    const v = props[cb.field];
    if (cb.rules === 'landuse') return landuseColor(v);
    if (cb.map) return cb.map[v] || cb.map._ || st.color || '#3949ab';
    if (cb.steps) { let c = cb.steps[0][1]; for (const [min, col] of cb.steps) if (Number(v) >= min) c = col; return c; }
  }
  return st.color || '#3949ab';
}

// צבע מייצג לשכבה (לסימון בסרגל הצד)
export function layerSwatch(layer) {
  const st = layer.style || {};
  if (st.colorBy && st.colorBy.rules === 'landuse') return 'linear-gradient(90deg,#ffe066,#c8875a,#7cc36b,#b39ddb)';
  if (st.colorBy && st.colorBy.map && st.colorBy.field === 'internet_short_status') return 'linear-gradient(90deg,#1565c0,#ef6c00,#eb0000)';
  if (st.colorBy && st.colorBy.steps) return `linear-gradient(90deg,${st.colorBy.steps.map(s => s[1]).join(',')})`;
  if (st.colorBy && st.colorBy.map) { const vals = Object.values(st.colorBy.map).slice(0, 4); return vals.length > 1 ? `linear-gradient(90deg,${vals.join(',')})` : vals[0]; }
  return st.fillColor || st.color || '#3949ab';
}

export function pathStyle(layer, props, opts) {
  const st = layer.style || {};
  let color = featureColor(layer, props);
  if (opts.colorByNb && props._nbIds && props._nbIds[0]) color = opts.nbColors[props._nbIds[0]] || color;
  const polygon = layer.geom === 'polygon';
  if (color === 'none') return { color: '#9e9e9e', weight: 1, opacity: opts.opacity * 0.8, dashArray: '3,4', fillOpacity: 0, fill: true };
  return {
    color: polygon && st.colorBy && st.colorBy.rules === 'landuse' && !opts.colorByNb ? '#5d5d5d' : color,
    weight: st.weight ?? (polygon ? 1.5 : 3),
    opacity: Math.min(1, opts.opacity + 0.1),
    fillColor: st.fillColor && !opts.colorByNb ? st.fillColor : color,
    fillOpacity: polygon ? (st.fillOpacity ?? 0.25) * (opts.opacity / 0.85) : 0,
    dashArray: st.dashArray || null,
  };
}

export function pointStyle(layer, props, opts) {
  const st = layer.style || {};
  let color = featureColor(layer, props);
  if (opts.colorByNb && props._nbIds && props._nbIds[0]) color = opts.nbColors[props._nbIds[0]] || color;
  return { radius: st.radius || 5, color: '#ffffff', weight: 1.2, fillColor: color, fillOpacity: Math.min(1, opts.opacity + 0.1), opacity: opts.opacity };
}

export const STATUS_LABELS = {
  verified: { label: 'מאומת — מקור רשמי, עודכן ב-3 השנים האחרונות', short: 'מאומת', icon: '✔' },
  official_unverified: { label: 'מידע ממקור רשמי – עדכניות לא אומתה', short: 'רשמי – עדכניות לא אומתה', icon: '◐' },
  missing: { label: 'לא נמצא מידע רשמי זמין', short: 'לא נמצא מידע רשמי זמין', icon: '○' },
};
