// מנגנון המפה — Leaflet + Proj4Leaflet.
// מפות הרקע העירוניות הן מטמוני אריחים ברשת ישראל החדשה (EPSG:2039), ולכן המפה עובדת ב-CRS זה
// כשנבחר רקע עירוני, וב-EPSG:3857 כשנבחר OSM/ללא. החלפת CRS יוצרת את המפה מחדש ושומרת מרכז וקנה מידה.
import { pathStyle, pointStyle } from './styles.js';
import { buildPopup } from './popups.js';

const L = window.L;
const ITM_DEF = '+proj=tmerc +lat_0=31.7343936111111 +lon_0=35.2045169444444 +k=1.0000067 +x_0=219529.584 +y_0=626907.39 ' +
  '+ellps=GRS80 +towgs84=-24.0024,-17.1032,-17.8444,-0.33077,-1.85269,1.66969,5.4248 +units=m +no_defs';

// המסכה מעל שכבות המידע ומתחת לגבולות: מה שמחוץ לשכונות הנבחרות מוחשך, גם חלקים של פריטים חוצי-גבול
const PANES = [['polys', 400], ['lines', 420], ['points', 440], ['mask', 445], ['nbline', 450]];

function metersPerPixel(map) {
  const c = map.getCenter();
  const p1 = map.latLngToContainerPoint(c);
  const c2 = map.containerPointToLatLng([p1.x + 100, p1.y]);
  return map.distance(c, c2) / 100;
}

export class MapManager {
  constructor(el, { catalog, neighborhoods, ctx, onNbClick, onStatus }) {
    this.el = el;
    this.catalog = catalog;
    this.neighborhoods = neighborhoods;
    this.ctx = ctx;
    this.onNbClick = onNbClick;
    this.onStatus = onStatus || (() => {});
    this.layerByKey = Object.fromEntries(catalog.layers.map(l => [l.key, l]));
    this.overlays = {};      // key -> L.GeoJSON
    this.featureIndex = {};  // featureId -> leaflet layer
    this.state = null;
    this.basemapId = null;
  }

  // ── יצירת מפה לפי מפת רקע ────────────────────────────────────────────
  setBasemap(id, view) {
    const bm = this.catalog.basemaps.find(b => b.id === id) || this.catalog.basemaps[0];
    const needsNew = !this.map || this.crsKey(bm) !== this.crsKey(this.currentBm);
    const prevView = view || (this.map ? { center: this.map.getCenter(), mpp: metersPerPixel(this.map) } : null);
    if (needsNew) this.createMap(bm, prevView);
    else this.setTiles(bm);
    this.currentBm = bm;
    this.basemapId = bm.id;
    if (needsNew && this.state) this.render(this.state, { refit: false });
  }
  crsKey(bm) { return bm ? (bm.crs === 'EPSG:2039' ? `2039:${bm.origin.join(',')}:${bm.resolutions.length}` : '3857') : null; }

  createMap(bm, view) {
    if (this.map) { this.map.remove(); this.overlays = {}; this.featureIndex = {}; this.nbLayer = null; this.maskLayer = null; }
    let crs = L.CRS.EPSG3857, maxZoom = 19, minZoom = 10;
    if (bm.crs === 'EPSG:2039') {
      crs = new L.Proj.CRS('EPSG:2039', ITM_DEF, { origin: bm.origin, resolutions: bm.resolutions });
      maxZoom = bm.resolutions.length - 1; minZoom = Math.max(0, bm.resolutions.findIndex(r => r < 40));
    }
    this.map = L.map(this.el, { crs, zoomControl: true, minZoom, maxZoom, preferCanvas: false, attributionControl: true, zoomSnap: 1 });
    this.map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
    L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(this.map);
    for (const [name, z] of PANES) { const p = this.map.createPane(name); p.style.zIndex = z; }
    this.map.getPane('mask').style.pointerEvents = 'none';
    // פוליגונים על canvas (ביצועים — אלפי מבנים); קווים ונקודות ב-SVG: canvas עליון בולע את כל הלחיצות
    // ומונע לחיצה על שכבות שמתחתיו, בעוד SVG קולט לחיצה רק על צורה מצוירת.
    this.renderers = {
      polys: L.canvas({ pane: 'polys', padding: 0.5, tolerance: 2 }),
      lines: L.svg({ pane: 'lines', padding: 0.5 }),
      points: L.svg({ pane: 'points', padding: 0.5 }),
    };
    this.setTiles(bm);
    if (view && view.center) {
      // קנה מידה משמר בין מערכות קואורדינטות
      let z;
      if (bm.crs === 'EPSG:2039') { z = 0; bm.resolutions.forEach((r, i) => { if (r >= view.mpp * 0.98) z = i; }); }
      else z = Math.round(Math.log2(156543.03392 * Math.cos(view.center.lat * Math.PI / 180) / view.mpp));
      this.map.setView(view.center, Math.max(minZoom, Math.min(maxZoom, z)));
    } else {
      this.map.fitBounds(this.allNbBounds(), { padding: [20, 20] });
    }
    this.map.on('moveend', () => this.onStatus({ type: 'view', center: this.map.getCenter(), zoom: this.map.getZoom() }));
  }

  setTiles(bm) {
    if (this.tiles) { this.map.removeLayer(this.tiles); this.tiles = null; }
    this.el.style.background = bm.id === 'none' ? '#f2efe9' : '#e8e4dc';
    if (!bm.url) return;
    this.tiles = L.tileLayer(bm.url, {
      tileSize: bm.tileSize || 256, maxZoom: this.map.getMaxZoom(), maxNativeZoom: bm.crs === 'EPSG:2039' ? bm.resolutions.length - 1 : 19,
      attribution: bm.attribution, opacity: this.state ? this.state.baseOpacity : 1, crossOrigin: false
    }).addTo(this.map);
  }

  allNbBounds() {
    return L.geoJSON(this.neighborhoods).getBounds();
  }

  // ── רינדור לפי מצב ──────────────────────────────────────────────────
  // state: { selectedNbs:Set, active:Set, filters:{key:{field:Set(excluded)}}, data:{key:FC}, opacity, baseOpacity, colorByNb, mask }
  render(state, { refit } = {}) {
    const prev = this.state;
    this.state = state;
    if (!this.map) return;
    if (this.tiles && (!prev || prev.baseOpacity !== state.baseOpacity)) this.tiles.setOpacity(state.baseOpacity);
    this.renderNeighborhoods(state);
    const styleDirty = !prev || prev.opacity !== state.opacity || prev.colorByNb !== state.colorByNb || prev.selectedNbs !== state.selectedNbs || prev.filters !== state.filters;
    for (const key of Object.keys(this.overlays)) {
      if (!state.active.has(key) || !state.data[key]) { this.map.removeLayer(this.overlays[key]); delete this.overlays[key]; }
    }
    for (const key of state.active) {
      const layer = this.layerByKey[key];
      if (!layer || !state.data[key]) continue;
      if (this.overlays[key] && !styleDirty && prev && prev.data[key] === state.data[key]) continue;
      if (this.overlays[key]) this.map.removeLayer(this.overlays[key]);
      this.overlays[key] = this.buildOverlay(layer, state.data[key], state);
      this.overlays[key].addTo(this.map);
    }
    if (refit) this.fitSelected(state.selectedNbs);
  }

  renderNeighborhoods(state) {
    if (this.nbLayer) this.map.removeLayer(this.nbLayer);
    if (this.maskLayer) { this.map.removeLayer(this.maskLayer); this.maskLayer = null; }
    const sel = state.selectedNbs;
    this.nbLayer = L.geoJSON(this.neighborhoods, {
      pane: 'nbline', interactive: false,
      style: f => sel.has(f.properties.id)
        ? { color: f.properties.color, weight: 3.5, opacity: 0.95, fill: false }
        : { color: '#555', weight: 1.5, opacity: 0.7, dashArray: '6,5', fill: false },
      onEachFeature: (f, lyr) => {
        lyr.bindTooltip(f.properties.name, { permanent: true, direction: 'center', className: 'nb-label', interactive: true, opacity: sel.has(f.properties.id) ? 1 : 0.6 });
        lyr.on('add', () => {
          const t = lyr.getTooltip();
          const el = t && t.getElement();
          if (el) { el.style.setProperty('--nb', f.properties.color); el.style.cursor = 'pointer'; el.title = 'פתח כרטיס שכונה'; L.DomEvent.on(el, 'click', ev => { L.DomEvent.stop(ev); this.onNbClick(f.properties.id); }); }
        });
      }
    }).addTo(this.map);
    if (state.mask) {
      // מסכה מחוץ לשכונות הנבחרות — "הצגת חמש השכונות בלבד"
      // מסגרת אזורית (ולא "כל העולם") — הטלת TM של רשת ישראל אינה מוגדרת הרחק מאזור ההטלה
      const world = [[31.35, 34.75], [31.35, 35.65], [32.15, 35.65], [32.15, 34.75]];
      const holes = [];
      for (const f of this.neighborhoods.features) {
        if (!sel.has(f.properties.id)) continue;
        const g = f.geometry;
        const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
        for (const p of polys) holes.push(p[0].map(([x, y]) => [y, x]));
      }
      this.maskLayer = L.polygon([world, ...holes], { pane: 'mask', interactive: false, stroke: false, fillColor: '#1a1a2e', fillOpacity: 0.55 }).addTo(this.map);
    }
  }

  visible(feature, key, state) {
    const p = feature.properties;
    if (!p._nbIds || !p._nbIds.some(id => state.selectedNbs.has(id))) return false;
    const flt = state.filters[key];
    if (flt) for (const [field, excluded] of Object.entries(flt)) {
      if (!excluded || !excluded.size) continue;
      const v = p[field] == null ? '(ללא ערך)' : String(p[field]);
      if (excluded.has(v)) return false;
    }
    return true;
  }

  buildOverlay(layer, fc, state) {
    const nbColors = Object.fromEntries(this.neighborhoods.features.map(f => [f.properties.id, f.properties.color]));
    const opts = { opacity: state.opacity, colorByNb: state.colorByNb, nbColors };
    const pane = layer.geom === 'point' ? 'points' : layer.geom === 'line' ? 'lines' : 'polys';
    return L.geoJSON(fc, {
      pane, renderer: this.renderers[pane],
      filter: f => this.visible(f, layer.key, state),
      style: f => pathStyle(layer, f.properties, opts),
      pointToLayer: (f, latlng) => L.circleMarker(latlng, { ...pointStyle(layer, f.properties, opts), pane, renderer: this.renderers.points }),
      onEachFeature: (f, lyr) => {
        this.featureIndex[f.id] = lyr;
        lyr.on('click', e => { L.DomEvent.stopPropagation(e); this.openPopup(f, layer, e.latlng); });
        if (layer.geom !== 'point') {
          lyr.on('mouseover', () => lyr.setStyle({ weight: (layer.style.weight ?? 1.5) + 2 }));
          lyr.on('mouseout', () => lyr.setStyle({ weight: layer.style.weight ?? (layer.geom === 'polygon' ? 1.5 : 3) }));
        }
      }
    });
  }

  openPopup(feature, layer, latlng) {
    const { html, className } = buildPopup(feature, layer, this.ctx);
    L.popup({ maxWidth: 360, minWidth: 260, autoPanPadding: [30, 30], className })
      .setLatLng(latlng).setContent(html).openOn(this.map);
  }

  // מיקוד והצגת פריט מתוך רשימה (כרטיס שכונה / חיפוש)
  focusFeature(feature, layer) {
    const g = L.geoJSON(feature);
    const b = g.getBounds();
    if (feature.geometry.type === 'Point') this.map.setView(b.getCenter(), Math.max(this.map.getZoom(), this.map.getMaxZoom() - 3));
    else this.map.fitBounds(b, { padding: [60, 60], maxZoom: this.map.getMaxZoom() - 2 });
    let at = b.getCenter();
    if (feature.geometry.type !== 'Point') {
      // נקודה בתוך הפוליגון (מרכז התיבה יכול ליפול מחוץ לו)
      const lyr = this.featureIndex[feature.id];
      if (lyr && lyr.getCenter) try { at = lyr.getCenter(); } catch (e) { /* קווים מרובים */ }
    }
    setTimeout(() => this.openPopup(feature, layer, at), 350);
  }

  fitSelected(selected) {
    const fs = this.neighborhoods.features.filter(f => selected.has(f.properties.id));
    if (!fs.length) return;
    this.map.fitBounds(L.geoJSON({ type: 'FeatureCollection', features: fs }).getBounds(), { padding: [30, 30] });
  }
  fitNb(id) { this.fitSelected(new Set([id])); }
  invalidate() { if (this.map) this.map.invalidateSize(); }
}
