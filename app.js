/* ================================================================
   CONFIGURATION
   Centralised, easy-to-edit constants. Change these, not the logic.
   ================================================================ */

// Supabase table holding the former RisalaCoordinates.csv data (publishable key, read-only via RLS).
const SUPABASE_URL = 'https://yrlpnxinqtugjzmrzidd.supabase.co';
const SUPABASE_KEY = 'sb_publishable_MvInXUZZezxug9fnbdp1MQ_7QrRGtok';
const SUPABASE_TABLE = 'RisalaCoordinates';
const GEOHAMISH_TABLE = 'GeoHamish';
const FETCH_TIMEOUT_MS = 25000;

// Display labels for the popup card.
const LABELS = {
  Latitude: 'العرض حسب الرسالة الشريفة',
  LongORG: 'الطول حسب الرسالة الشريفة',
  noInfo: 'لا توجد معلومات إضافية.'
};

// Google Satellite (no labels) XYZ endpoint. "lyrs=s" = satellite only.
const BASEMAP_URL = 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}';

// Marker / label style tuning.
const BASE_RADIUS = 7;          // px, pin radius at scale 1
const BASE_FONT_SIZE = 12;      // px, label size at scale 1
const MIN_RADIUS = 4;           // px, pins never get smaller than this
const MIN_FONT_SIZE = 9;        // px, labels never get smaller than this
const HOVER_SCALE = 1.35;       // size of the hovered / selected place
const HOVER_MIN_FONT = 16;      // px, a highlighted name is at least this large, even when zoomed out
const PHONE_START_ZOOM = 4.2;
const PULSE_MS = 1300;          // one ripple around the hovered pin
const ANIM_MS = 65;             // hover animation time constant, lower = snappier
const ZOOM_REF_MIN = 2;         // map zoom considered "fully zoomed out"
const ZOOM_REF_MAX = 16;        // map zoom considered "fully zoomed in"
const ZOOM_SCALE_MIN = 0.2;
const ZOOM_SCALE_MAX = 3;

// Layouts, matching the media queries in map.css.
const phoneLayout = window.matchMedia('(max-width: 700px)');
// Too small to show the layers panel and a place card side by side.
const compactLayout = window.matchMedia('(max-width: 1000px), (max-height: 500px)');

// Ensure color values from CSV are valid CSS colors.
function normalizeColor(primary, fallback){
  const tryColor = (value) => {
    if (!value) return null;
    const str = String(value).trim();
    if (!str) return null;

    // Convert plain hex like "8140DC" into "#8140DC".
    if (/^[0-9a-fA-F]{6}$/.test(str) || /^[0-9a-fA-F]{3}$/.test(str)) {
      return `#${str}`;
    }

    // Accept already-valid CSS color strings (#hex, rgb(), hsl(), names, etc).
    if (typeof CSS !== 'undefined' && CSS.supports && CSS.supports('color', str)) {
      return str;
    }

    return null;
  };

  return tryColor(primary) || tryColor(fallback) || '#ff5252';
}

function getReadableTextColor(color){
  const hex = normalizeColor(color);
  const short = /^#([0-9a-fA-F]{3})$/.exec(hex);
  const long = /^#([0-9a-fA-F]{6})$/.exec(hex);

  if (short){
    const chars = short[1];
    const r = parseInt(chars[0] + chars[0], 16);
    const g = parseInt(chars[1] + chars[1], 16);
    const b = parseInt(chars[2] + chars[2], 16);
    const luminance = (0.299 * r) + (0.587 * g) + (0.114 * b);
    return luminance > 170 ? '#2E2A3D' : '#FFFFFF';
  }

  if (long){
    const value = long[1];
    const r = parseInt(value.slice(0, 2), 16);
    const g = parseInt(value.slice(2, 4), 16);
    const b = parseInt(value.slice(4, 6), 16);
    const luminance = (0.299 * r) + (0.587 * g) + (0.114 * b);
    return luminance > 170 ? '#2E2A3D' : '#FFFFFF';
  }

  return '#FFFFFF';
}

/* ================================================================
   MAP INITIALISATION
   ================================================================ */
const satelliteLayer = new ol.layer.Tile({
  preload: 3, // low-zoom tiles load first, so panning shows a blurry map instead of black
  source: new ol.source.XYZ({
    url: BASEMAP_URL,
    attributions: '© Google',
    maxZoom: 20
  }),
  properties: { title: 'Google Satellite', isBasemap: true }
});
satelliteLayer.setZIndex(0);

const map = new ol.Map({
  target: 'map',
  layers: [satelliteLayer], // vector sublayers are added once the data is loaded
  view: new ol.View({
    center: ol.proj.fromLonLat([45, 28]), // temporary; refit after data loads
    zoom: 3,
    minZoom: 1,
    maxZoom: 20,
    enableRotation: false // two-finger zoom must not tilt the map
  }),
  controls: ol.control.defaults.defaults({
    zoom: false,
    rotate: false,
    attributionOptions: { collapsible: true }
  })
});

function setSatelliteVisibility(visible){
  satelliteLayer.setVisible(visible);
  map.getTargetElement().style.backgroundColor = visible ? '' : '#ffffff';
  if (graticuleController) graticuleController.setLineColor(!visible);
}

function clamp(value, min, max){
  return Math.min(max, Math.max(min, value));
}

function getZoomResponsiveScale(resolution){
  const zoom = map.getView().getZoomForResolution(resolution);
  const safeZoom = Number.isFinite(zoom) ? zoom : ZOOM_REF_MIN;
  const t = clamp((safeZoom - ZOOM_REF_MIN) / (ZOOM_REF_MAX - ZOOM_REF_MIN), 0, 1);
  return ZOOM_SCALE_MIN + ((ZOOM_SCALE_MAX - ZOOM_SCALE_MIN) * t);
}

/* ================================================================
   PLACE STYLES (pin + label)
   Every name is always drawn. Labels that would cover each other are
   moved to a free side of their pin (see getLabelLayout).
   ================================================================ */
const LABEL_THEMES = {
  risala: { text: '#000000', halo: '#ffffff', box: 'rgba(255,255,255,0.6)', boxStrong: '#ffffff', border: 'rgba(0,0,0,0.12)', ring: '31,41,51' },
  now:    { text: '#ffffff', halo: null, box: 'rgba(0,0,0,0.64)', boxStrong: '#0b2530', border: 'rgba(255,255,255,0.18)', ring: '255,255,255' }
};
const LABEL_PADDING = [2, 6, 1, 6];
const themeOf = (feature) => (feature.get('isGeoPlacesNowFeature') ? 'now' : 'risala');
const pinRadius = (scale) => Math.max(MIN_RADIUS, BASE_RADIUS * scale);
// Small when zoomed far out, full size from about zoom 5 (scale 0.8), then growing with the map.
const labelFont = (scale) => Math.round(Math.max(
  clamp(MIN_FONT_SIZE + (scale - 0.6) / 0.2 * (BASE_FONT_SIZE - MIN_FONT_SIZE), MIN_FONT_SIZE, BASE_FONT_SIZE),
  BASE_FONT_SIZE * scale
));

function makePinStyle(color, radius){
  return new ol.style.Style({
    image: new ol.style.Circle({
      radius,
      fill: new ol.style.Fill({ color }),
      stroke: new ol.style.Stroke({ color: '#ffffff', width: 2 })
    }),
    zIndex: 1 // points stay above the labels of their layer
  });
}

const pinStyleCache = new Map();
function getPinStyle(color, scale){
  const radius = Math.round(pinRadius(scale) * 2) / 2;
  const key = color + '|' + radius;
  if (!pinStyleCache.has(key)) pinStyleCache.set(key, makePinStyle(color, radius));
  return pinStyleCache.get(key);
}

// side = [x, y]: -1 / 0 / 1 for left / centre / right and above / middle / below the pin.
function makeLabelStyle(name, themeName, scale, side, grow = 1){
  const theme = LABEL_THEMES[themeName];
  const gap = pinRadius(scale) + 6;
  const [sx, sy] = side;
  return new ol.style.Style({
    text: new ol.style.Text({
      text: name,
      font: `700 ${labelFont(scale)}px Amiri, serif`,
      scale: grow,
      offsetX: sx * (sy ? gap / 2 : gap + 4),
      offsetY: sy * gap,
      textAlign: sx < 0 ? 'right' : sx > 0 ? 'left' : 'center',
      textBaseline: sy < 0 ? 'bottom' : sy > 0 ? 'top' : 'middle',
      fill: new ol.style.Fill({ color: theme.text }),
      stroke: theme.halo ? new ol.style.Stroke({ color: theme.halo, width: 3 }) : undefined,
      backgroundFill: new ol.style.Fill({ color: grow > 1 ? theme.boxStrong : theme.box }),
      backgroundStroke: new ol.style.Stroke({ color: theme.border, width: 1 }),
      padding: LABEL_PADDING
    })
  });
}

/* Chooses a side for every label at one zoom level. The side stored in the table (`adjust`) is
   tried first; another side is used only when it covers fewer labels and pins. Hidden sublayers
   count too, so names do not jump around when a layer is switched on or off. */
const LABEL_SIDES = [[0, -1], [0, 1], [1, 0], [-1, 0], [1, -1], [-1, -1], [1, 1], [-1, 1]];
const ADJUST_SIDES = { left: [-1, 0], right: [1, 0], down: [0, 1], bottom: [0, 1], up: [0, -1], top: [0, -1] };
const labelLayouts = {}; // theme name -> { resolution, sides: Map(feature -> side), styles: Map }
const measureCtx = document.createElement('canvas').getContext('2d');

function overlapArea(a, b){
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  return w > 0 && h > 0 ? w * h : 0;
}

function getLabelLayout(themeName, resolution){
  const saved = labelLayouts[themeName];
  if (saved && saved.resolution === resolution) return saved;

  const scale = getZoomResponsiveScale(resolution);
  const font = labelFont(scale);
  const radius = pinRadius(scale);
  const gap = radius + 6;
  const h = font * 1.5 + 4;
  measureCtx.font = `700 ${font}px Amiri, serif`;

  const features = themeName === 'now' ? geoPlacesNowController.getFeatures() : risalaFeatures;
  const items = features.map((feature) => {
    const [cx, cy] = feature.getGeometry().getCoordinates();
    const x = cx / resolution;
    const y = -cy / resolution;
    const w = measureCtx.measureText(feature.get('Name') || '').width + 14;
    const first = ADJUST_SIDES[String(feature.get('adjust') || '').trim().toLowerCase()] || LABEL_SIDES[0];
    const options = [first, ...LABEL_SIDES.filter((s) => s[0] !== first[0] || s[1] !== first[1])].map((side) => {
      const [sx, sy] = side;
      const ax = x + sx * (sy ? gap / 2 : gap + 4);
      const left = sx < 0 ? ax - w : sx > 0 ? ax : ax - w / 2;
      const top = sy < 0 ? y - gap - h : sy > 0 ? y + gap : y - h / 2;
      return { side, box: [left, top, left + w, top + h] };
    });
    const r = radius + 2;
    return { feature, options, pin: [x - r, y - r, x + r, y + r], chosen: options[0] };
  });

  // A few passes: each label picks its best side given where the others are now.
  for (let pass = 0; pass < 4; pass++){
    let moved = false;
    items.forEach((item) => {
      let best = null;
      let bestCost = Infinity;
      item.options.forEach((option, i) => {
        let cost = i * font * 0.4;
        for (const other of items){
          if (other === item) continue;
          cost += overlapArea(option.box, other.chosen.box) + overlapArea(option.box, other.pin) * 1.5;
          if (cost >= bestCost) return;
        }
        best = option;
        bestCost = cost;
      });
      if (best !== item.chosen){
        item.chosen = best;
        moved = true;
      }
    });
    if (!moved) break;
  }

  const layout = { resolution, sides: new Map(items.map((i) => [i.feature, i.chosen.side])), styles: new Map() };
  labelLayouts[themeName] = layout;
  return layout;
}

// Style of the two point layers.
function basePlaceStyle(feature, resolution){
  const themeName = themeOf(feature);
  const layout = getLabelLayout(themeName, resolution);
  let styles = layout.styles.get(feature);
  if (!styles){
    const scale = getZoomResponsiveScale(resolution);
    styles = [
      getPinStyle(feature.get('Pincolor'), scale),
      makeLabelStyle(feature.get('Name') || '', themeName, scale, layout.sides.get(feature))
    ];
    layout.styles.set(feature, styles);
  }
  return styles;
}

// The label sizes above are only right once the Amiri font has arrived.
if (document.fonts){
  document.fonts.load('700 12px Amiri', 'مكة').then(() => {
    Object.keys(labelLayouts).forEach((key) => delete labelLayouts[key]);
    map.getAllLayers().forEach((layer) => { if (layer.get('isPlaceLayer')) layer.changed(); });
  }).catch(() => {});
}

/* ================================================================
   HIGHLIGHT LAYER
   The hovered and the selected place are drawn again on top: pin and
   name grow smoothly, and a ripple spreads from the hovered pin. The
   normal drawing underneath stays untouched, so nothing else on the
   map moves or flickers.
   ================================================================ */
const highlightSource = new ol.source.Vector();
const highlightLayer = new ol.layer.Vector({
  source: highlightSource,
  updateWhileAnimating: true,
  updateWhileInteracting: true,
  properties: { isHighlightLayer: true },
  style: highlightStyle
});
highlightLayer.setZIndex(50);
map.addLayer(highlightLayer);

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const highlightMarks = new Map(); // place feature -> its enlarged copy
let hoveredFeature = null;
let hoverStart = 0;
let selectedFeature = null;
let highlightRaf = 0;
let highlightTime = 0;

// mark.t runs from 0 (normal size) to 1 (fully enlarged).
function highlightStyle(mark, resolution){
  const place = mark.get('place');
  const themeName = themeOf(place);
  const scale = getZoomResponsiveScale(resolution);
  const t = mark.get('t');
  const full = Math.max(HOVER_SCALE, HOVER_MIN_FONT / labelFont(scale));
  const radius = pinRadius(scale) * (1 + (HOVER_SCALE - 1) * t);
  const styles = [
    makePinStyle(place.get('Pincolor'), radius),
    makeLabelStyle(place.get('Name') || '', themeName, scale,
      getLabelLayout(themeName, resolution).sides.get(place), 1 + (full - 1) * t + 0.001)
  ];
  if (place === hoveredFeature && !reducedMotion.matches){
    const p = ((performance.now() - hoverStart) % PULSE_MS) / PULSE_MS;
    styles.unshift(new ol.style.Style({
      image: new ol.style.Circle({
        radius: radius + 2 + 20 * (1 - (1 - p) * (1 - p)),
        stroke: new ol.style.Stroke({ color: `rgba(${LABEL_THEMES[themeName].ring},${(0.9 * (1 - p)).toFixed(3)})`, width: 2.5 })
      })
    }));
  }
  return styles;
}

function syncHighlights(){
  [hoveredFeature, selectedFeature].forEach((place) => {
    if (!place || highlightMarks.has(place)) return;
    const mark = new ol.Feature({ geometry: place.getGeometry(), place, t: 0 });
    highlightMarks.set(place, mark);
    highlightSource.addFeature(mark);
  });
  if (!highlightRaf){
    highlightTime = performance.now();
    highlightRaf = requestAnimationFrame(stepHighlights);
  }
}

// Eased by elapsed time, not by frame count, so slow devices finish it just as fast.
function stepHighlights(){
  const now = performance.now();
  const ease = 1 - Math.exp(-(now - highlightTime) / ANIM_MS);
  highlightTime = now;
  let moving = Boolean(hoveredFeature) && !reducedMotion.matches; // the ripple keeps running
  highlightMarks.forEach((mark, place) => {
    const target = (place === hoveredFeature || place === selectedFeature) ? 1 : 0;
    const diff = target - mark.get('t');
    if (Math.abs(diff) >= 0.01){
      mark.set('t', mark.get('t') + diff * ease);
      moving = true;
    } else if (target === 0){
      highlightSource.removeFeature(mark);
      highlightMarks.delete(place);
    } else {
      mark.set('t', 1);
    }
  });
  highlightLayer.changed();
  highlightRaf = moving ? requestAnimationFrame(stepHighlights) : 0;
}

function setHovered(place){
  if (place === hoveredFeature) return;
  hoveredFeature = place;
  hoverStart = performance.now();
  syncHighlights();
}

function setSelected(place){
  if (place === selectedFeature) return;
  selectedFeature = place;
  syncHighlights();
}

/* ================================================================
   LAYERS AND CONTROLLERS
   Rows are grouped by "SubLayer" into one vector layer per group, all
   inside a parent group named "RisalaCoordinates".
   ================================================================ */
const subLayerGroup = new ol.layer.Group({
  properties: { title: 'RisalaCoordinates' },
  layers: []
});
subLayerGroup.setVisible(false);
subLayerGroup.setZIndex(10);
map.addLayer(subLayerGroup);

let geoPlacesNowController = null;
const graticuleController = window.initMapGraticule ? window.initMapGraticule({ map }) : null;
const arabicLinesController = window.initArabicLinesLayer ? window.initArabicLinesLayer({ map }) : null;
const measureController = window.initMapMeasure ? window.initMapMeasure({ map }) : null;

const panelCollapseState = { geoPlacesNow: false };
const risalaFeatures = [];
let risalaModeActive = false;
// What the user chose in the panel; restored when leaving the Risala mode.
let satelliteWanted = true;
let geoPlacesWanted = true;

/* ================================================================
   DATA
   ================================================================ */
async function fetchSupabaseRows(table = SUPABASE_TABLE, order = 'Srno.asc'){
  const pageSize = 1000;
  const all = [];
  for (let from = 0; ; from += pageSize){
    const url = SUPABASE_URL + '/rest/v1/' + encodeURIComponent(table) +
      '?select=*&order=' + order + '&limit=' + pageSize + '&offset=' + from;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, { headers: { apikey: SUPABASE_KEY }, signal: abort.signal });
      if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
      const page = await res.json();
      all.push(...page);
      if (page.length < pageSize) break;
    } finally {
      clearTimeout(timer);
    }
  }
  // Match the old CSV shape: every value a string, null -> ''.
  return all.map(r => {
    const o = {};
    Object.keys(r).forEach(k => { o[k] = r[k] == null ? '' : String(r[k]); });
    return o;
  });
}

// GeoHamish: extra information keyed by place name (الموقع), holding HTML in المعلومات.
// Names must match exactly; only surrounding/repeated whitespace is ignored.
// It is about ten times larger than the coordinates, so the map does not wait for it.
let geoHamishInfo = null; // null until loaded
let geoHamishLoading = null;

function normalizePlaceName(s){
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

function loadGeoHamishInfo(){
  if (geoHamishInfo || geoHamishLoading) return;
  geoHamishLoading = fetchSupabaseRows(GEOHAMISH_TABLE, 'Key.asc').then(rows => {
    const info = new Map();
    rows.forEach(r => {
      const key = normalizePlaceName(r['الموقع']);
      const html = r['المعلومات'] || '';
      if (!key || !html.trim()) return;
      info.set(key, info.has(key) ? info.get(key) + '<br><br>' + html : html);
    });
    geoHamishInfo = info;
  }).catch(err => {
    console.warn('GeoHamish load error (retried when a place is opened):', err);
  }).then(() => {
    geoHamishLoading = null;
    if (selectedFeature) renderPopupInfo(selectedFeature);
  });
}

// Whitelist sanitizer: keeps rich-text formatting (bold, italic, highlight, sup/sub, colours,
// lists, links...) and drops scripts, event handlers and unsafe URLs/styles.
const INFO_ALLOWED_TAGS = new Set(['B','STRONG','I','EM','U','S','STRIKE','DEL','INS','MARK','SUP','SUB','SMALL',
  'BIG','BR','P','DIV','SPAN','FONT','H1','H2','H3','H4','H5','H6','UL','OL','LI','BLOCKQUOTE','HR','A','CODE',
  'PRE','TABLE','THEAD','TBODY','TR','TD','TH','CENTER','Q','CITE','ABBR']);
const INFO_ALLOWED_ATTRS = new Set(['style','class','dir','lang','title','color','size','face','align','colspan','rowspan','href','target','rel']);

function sanitizeInfoHtml(html){
  const doc = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
  const clean = node => {
    Array.from(node.childNodes).forEach(child => {
      if (child.nodeType === Node.TEXT_NODE) return;
      if (child.nodeType !== Node.ELEMENT_NODE || !INFO_ALLOWED_TAGS.has(child.tagName)){
        if (child.nodeType === Node.ELEMENT_NODE && /^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|NOSCRIPT|TEMPLATE)$/.test(child.tagName)){
          child.remove();
        }else if (child.nodeType === Node.ELEMENT_NODE){
          clean(child);
          child.replaceWith(...Array.from(child.childNodes));
        }else{
          child.remove();
        }
        return;
      }
      Array.from(child.attributes).forEach(attr => {
        const name = attr.name.toLowerCase();
        const val = attr.value;
        if (!INFO_ALLOWED_ATTRS.has(name)
          || (name === 'href' && !/^(https?:|mailto:|#)/i.test(val.trim()))
          || (name === 'style' && /url\s*\(|expression|@import|position\s*:|javascript:/i.test(val))){
          child.removeAttribute(attr.name);
        }
      });
      if (child.tagName === 'A'){
        child.setAttribute('target', '_blank');
        child.setAttribute('rel', 'noopener noreferrer');
      }
      clean(child);
    });
  };
  clean(doc.body);
  return paragraphizeInfo(doc);
}

// Wraps text inside ( ) only (brackets included) in span.info-brk, even when the
// brackets are separated by inline tags such as <sup>. Depth resets for every paragraph.
function markBrackets(el){
  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);

  let depth = 0;
  nodes.forEach(node => {
    const segments = [];
    let buf = '';
    let bufInside = false;
    for (const ch of node.nodeValue){
      if (ch === '(') depth++;
      const inside = depth > 0;
      if (inside !== bufInside && buf){
        segments.push([buf, bufInside]);
        buf = '';
      }
      bufInside = inside;
      buf += ch;
      if (ch === ')' && depth > 0) depth--;
    }
    if (buf) segments.push([buf, bufInside]);
    if (!segments.some(s => s[1])) return;

    const frag = doc.createDocumentFragment();
    segments.forEach(([text, inside]) => {
      if (inside){
        const span = doc.createElement('span');
        span.className = 'info-brk';
        span.textContent = text;
        frag.appendChild(span);
      }else{
        frag.appendChild(doc.createTextNode(text));
      }
    });
    node.replaceWith(frag);
  });
}

// Splits cleaned HTML into paragraphs (at <br> runs and block elements) and tags each as
// Arabic (RTL, 16pt) or English (LTR, 12pt) by whichever script dominates its text.
function paragraphizeInfo(doc){
  const BLOCK = /^(P|DIV|H[1-6]|UL|OL|BLOCKQUOTE|TABLE|HR|PRE|CENTER)$/;
  const out = doc.createElement('div');
  let current = null;

  const addPara = el => {
    const text = el.textContent;
    const ar = (text.match(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g) || []).length;
    const lat = (text.match(/[A-Za-z]/g) || []).length;
    const isLatin = lat > ar;
    el.classList.add('info-para', isLatin ? 'info-en' : 'info-ar');
    el.setAttribute('dir', isLatin ? 'ltr' : 'rtl');
    if (/^\s*refer\b/i.test(text)) el.classList.add('info-ref');
    markBrackets(el);
    out.appendChild(el);
  };
  const flush = () => {
    if (current && current.textContent.trim()) addPara(current);
    current = null;
  };

  Array.from(doc.body.childNodes).forEach(node => {
    if (node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR'){
      flush();
    }else if (node.nodeType === Node.ELEMENT_NODE && BLOCK.test(node.tagName)){
      flush();
      if (node.textContent.trim()){
        const wrap = doc.createElement('div');
        wrap.appendChild(node);
        addPara(wrap);
      }
    }else{
      if (!current) current = doc.createElement('div');
      current.appendChild(node);
    }
  });
  flush();

  // The last English paragraph is the source when it contains italics (the cited title): show it at 10pt.
  const lastEnglish = Array.from(out.children).filter(el => el.classList.contains('info-en')).pop();
  if (lastEnglish && Array.from(lastEnglish.querySelectorAll('i, em, cite, [style*="italic" i]')).some(el => el.textContent.trim())){
    lastEnglish.classList.add('info-ref');
  }
  return out.innerHTML;
}

/* ================================================================
   LOADING SCREEN + START
   The bar fills toward 90% while the data downloads, then the overlay
   fades out and is removed. The first visit of the day holds the scene
   for a short minimum. Returning visitors get the coordinates saved by
   the previous visit at once, while a fresh copy is checked behind.
   ================================================================ */
const ROWS_CACHE_KEY = 'geo.rows.v1';
const LOADING_SEEN_KEY = 'geo.loadingSeen';
const LOADING_FIRST_MIN_MS = 1500;
const LOADING_RAMP_MS = 1800;

function readStorage(key){
  try { return localStorage.getItem(key); } catch (e) { return null; }
}
function writeStorage(key, value){
  try { localStorage.setItem(key, value); } catch (e) {}
}

const loadingSeenRecently = Date.now() - Number(readStorage(LOADING_SEEN_KEY) || 0) < 24 * 3600 * 1000;
writeStorage(LOADING_SEEN_KEY, String(Date.now()));
const loadingStart = Date.now();
const loadingOverlay = document.getElementById('loading-overlay');

function setLoadingProgress(v){
  document.getElementById('ld-fill').style.width = v + '%';
  document.getElementById('ld-pct').textContent = Math.round(v) + '%';
}
const ldTimer = setInterval(() => {
  setLoadingProgress(Math.min(90, (Date.now() - loadingStart) / LOADING_RAMP_MS * 90));
}, 100);

function hideLoading(){
  const wait = loadingSeenRecently ? 0 : Math.max(0, LOADING_FIRST_MIN_MS - (Date.now() - loadingStart));
  setTimeout(() => {
    clearInterval(ldTimer);
    setLoadingProgress(100);
    setTimeout(() => {
      loadingOverlay.classList.add('hidden');
      setTimeout(() => loadingOverlay.remove(), 500); // its animations would keep running unseen
    }, loadingSeenRecently ? 80 : 300);
  }, wait);
}

function showLoadError(err){
  clearInterval(ldTimer);
  console.error('Load error:', err);
  loadingOverlay.innerHTML =
    '<div class="ld-error" role="alert">تعذّر تحميل بيانات الخريطة.<br>تحقق من الاتصال بالإنترنت ثم أعد المحاولة.<br>' +
    '<button type="button">إعادة المحاولة</button></div>';
  loadingOverlay.querySelector('button').addEventListener('click', () => location.reload());
}

function showUpdateToast(){
  const toast = document.getElementById('toast');
  toast.innerHTML = '<span>تتوفر بيانات أحدث للمواقع</span><button type="button">تحديث</button><button type="button" class="plain">لاحقًا</button>';
  const [reload, later] = toast.querySelectorAll('button');
  reload.addEventListener('click', () => location.reload());
  later.addEventListener('click', () => { toast.hidden = true; });
  toast.hidden = false;
}

function startMap(rows){
  buildLayersFromRows(rows);
  hideLoading();
}

function start(){
  const saved = readStorage(ROWS_CACHE_KEY);
  let shown = false;
  if (saved){
    try {
      startMap(JSON.parse(saved));
      shown = true;
    } catch (err) {
      console.warn('Saved rows ignored:', err);
    }
  }

  fetchSupabaseRows().then(rows => {
    const text = JSON.stringify(rows);
    if (rows.length) writeStorage(ROWS_CACHE_KEY, text);
    if (!shown) startMap(rows);
    else if (rows.length && text !== saved) showUpdateToast();
  }).catch(err => {
    if (shown) console.warn('Could not check for newer data:', err);
    else showLoadError(err);
  });
  loadGeoHamishInfo();
}

function buildLayersFromRows(rows){
  const groups = new Map();
  rows.forEach(row => {
    const lat = parseFloat(row.Latitude);
    const lon = parseFloat(row.Longitude);
    const risalaLon = parseFloat(row.LongORG);
    if (Number.isNaN(lat) || Number.isNaN(lon)) return; // skip malformed rows

    const sub = (row.SubLayer && row.SubLayer.trim()) || 'Uncategorised';
    // This layer is only shown in the Risala mode, so it uses the Risala longitude.
    const feature = new ol.Feature({
      geometry: new ol.geom.Point(ol.proj.fromLonLat([Number.isNaN(risalaLon) ? lon : risalaLon, lat])),
      Name: row.Name,
      Latitude: row.Latitude,
      LongORG: row.LongORG,
      SubLayer: sub,
      Information: row.Information,
      Pincolor: normalizeColor(row.Pincolor, row.color),
      adjust: row.adjust
    });
    if (!groups.has(sub)) groups.set(sub, []);
    groups.get(sub).push(feature);
    risalaFeatures.push(feature);
  });

  const pointLayers = [];
  groups.forEach((features, title) => {
    const layer = new ol.layer.Vector({
      source: new ol.source.Vector({ features }),
      style: basePlaceStyle,
      properties: { title, isPlaceLayer: true }
    });
    pointLayers.push(layer);
    subLayerGroup.getLayers().push(layer);
  });

  if (window.initGeoPlacesNow){
    geoPlacesNowController = window.initGeoPlacesNow({
      map,
      rows,
      normalizeColor,
      style: basePlaceStyle
    });
  }

  if (window.initAqaleemBoundaries){
    window.initAqaleemBoundaries({ map, subLayerGroup, normalizeColor, pointLayers });
  }

  buildPanels();
  mapSearchInput.disabled = false;
  fitToPlaces(0);
  // All places at once is unreadable on a phone: start closer, in the middle of them.
  // The "show all" button still shows everything.
  const view = map.getView();
  if (phoneLayout.matches && view.getZoom() < PHONE_START_ZOOM){
    const middle = (axis) => {
      const values = getActiveFeatures().map(f => f.getGeometry().getCoordinates()[axis]).sort((a, b) => a - b);
      return values[values.length >> 1];
    };
    view.setZoom(PHONE_START_ZOOM);
    view.setCenter([middle(0), middle(1)]);
  }
}

/* ================================================================
   VIEW HELPERS
   ================================================================ */
function getActiveFeatures(){
  return risalaModeActive ? risalaFeatures : (geoPlacesNowController ? geoPlacesNowController.getFeatures() : []);
}

// Screen area covered by the toolbar and the open place card: [top, right, bottom, left].
function getCoveredArea(){
  const mapBox = map.getTargetElement().getBoundingClientRect();
  const bar = document.getElementById('top-toolbar').getBoundingClientRect();
  const area = [bar.bottom - mapBox.top + 12, 0, 0, 0];
  if (isPopupOpen()){
    if (phoneLayout.matches) area[2] = popupPeekEl.offsetHeight;
    else area[1] = popupEl.offsetWidth + 20;
  }
  return area;
}

function fitToPlaces(duration = 500){
  const features = getActiveFeatures();
  if (!features.length) return;
  const [w, h] = map.getSize() || [0, 0];
  const area = getCoveredArea();
  const side = Math.min(70, w * 0.08);
  const extra = Math.min(60, h * 0.08);
  map.getView().fit(
    ol.extent.boundingExtent(features.map(f => f.getGeometry().getCoordinates())),
    { padding: [area[0] + extra, area[1] + side, area[2] + extra, side], maxZoom: 5, duration }
  );
}

// Centers a place in the part of the map that is not covered by the toolbar or the card.
function centerOnPlace(feature, zoom){
  const view = map.getView();
  const area = getCoveredArea();
  const res = view.getResolutionForZoom(zoom);
  const [x, y] = feature.getGeometry().getCoordinates();
  view.animate({
    center: [x + (area[1] - area[3]) / 2 * res, y + (area[0] - area[2]) / 2 * res],
    zoom,
    duration: 550
  });
}

function zoomBy(delta){
  const view = map.getView();
  if (view.getAnimating()) view.cancelAnimations();
  view.animate({ zoom: view.getConstrainedZoom(view.getZoom() + delta), duration: 220 });
}
document.getElementById('zoom-in-btn').addEventListener('click', () => zoomBy(1));
document.getElementById('zoom-out-btn').addEventListener('click', () => zoomBy(-1));
document.getElementById('zoom-home-btn').addEventListener('click', () => fitToPlaces());

/* ================================================================
   LAYER PANELS
   One panel per map mode; both are rebuilt from the real layer state.
   ================================================================ */
function buildPanels(){
  buildLayerPanel();
  buildRisalaModePanel();
}

function appendReferenceRows(tree){
  if (graticuleController){
    tree.appendChild(makeLayerRow({
      label: 'خطوط الطول والعرض',
      checked: graticuleController.getVisible(),
      onToggle: (checked) => graticuleController.setVisible(checked),
      rowClass: 'parent',
      swatchColor: graticuleController.getSwatchColor()
    }));
  }
  if (arabicLinesController){
    tree.appendChild(makeLayerRow({
      label: 'الخطوط',
      checked: arabicLinesController.getVisible(),
      onToggle: (checked) => arabicLinesController.setVisible(checked),
      rowClass: 'parent',
      swatchColor: arabicLinesController.getSwatchColor()
    }));
  }
}

function buildLayerPanel(){
  const tree = document.getElementById('layer-tree');
  tree.innerHTML = '';

  if (geoPlacesNowController){
    const setGroupVisible = (visible) => {
      geoPlacesWanted = visible;
      if (!risalaModeActive) geoPlacesNowController.setVisible(visible);
    };
    const children = geoPlacesNowController.getSubLayers();
    const group = makeCollapsibleLayerGroup({
      label: 'GeoPlaces NOW',
      checked: geoPlacesWanted,
      onToggle: (checked) => {
        setGroupVisible(checked);
        children.forEach((layer) => layer.setVisible(checked));
        group.childrenContainer.querySelectorAll('input').forEach((box) => { box.checked = checked; });
      },
      swatchColor: normalizeColor(geoPlacesNowController.getFirstColor(), '#06202B'),
      collapseKey: 'geoPlacesNow'
    });
    children.forEach((layer) => {
      group.childrenContainer.appendChild(makeLayerRow({
        label: layer.get('title'),
        checked: layer.getVisible(),
        onToggle: (checked) => {
          layer.setVisible(checked);
          if (checked){
            group.parentCheckbox.checked = true;
            setGroupVisible(true);
          }
        },
        rowClass: 'child',
        swatchColor: firstPinColor(layer) || '#06202B'
      }));
    });
    tree.appendChild(group.root);
  }

  appendReferenceRows(tree);
  tree.appendChild(makeLayerRow({
    label: 'Google Satellite',
    checked: satelliteWanted,
    onToggle: (checked) => {
      satelliteWanted = checked;
      if (!risalaModeActive) setSatelliteVisibility(checked);
    },
    rowClass: 'parent'
  }));
}

function buildRisalaModePanel(){
  const tree = document.getElementById('risala-mode-tree');
  tree.innerHTML = '';
  subLayerGroup.getLayers().forEach((layer) => {
    tree.appendChild(makeLayerRow({
      label: layer.get('title'),
      checked: layer.getVisible(),
      onToggle: (checked) => layer.setVisible(checked),
      rowClass: 'child',
      swatchColor: firstPinColor(layer) || '#8B7FD1'
    }));
  });
  appendReferenceRows(tree);
}

// One representative pin colour of a sublayer, for the panel swatch.
function firstPinColor(layer){
  const first = layer.getSource().getFeatures()[0];
  return first ? first.get('Pincolor') : null;
}

function makeCollapsibleLayerGroup({ label, checked, onToggle, swatchColor, collapseKey }){
  const root = document.createElement('div');
  root.className = 'layer-group';
  const parentRow = makeLayerRow({ label, checked, onToggle, rowClass: 'parent', swatchColor });

  const collapseBtn = document.createElement('button');
  collapseBtn.type = 'button';
  collapseBtn.className = 'group-collapse-btn';
  collapseBtn.setAttribute('aria-label', `${label}: إظهار أو إخفاء القائمة`);
  collapseBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

  const childrenContainer = document.createElement('div');
  childrenContainer.className = 'layer-group-children';

  function setCollapsed(collapsed){
    panelCollapseState[collapseKey] = collapsed;
    root.classList.toggle('collapsed', collapsed);
    collapseBtn.setAttribute('aria-expanded', String(!collapsed));
  }
  collapseBtn.addEventListener('click', () => setCollapsed(!panelCollapseState[collapseKey]));
  setCollapsed(Boolean(panelCollapseState[collapseKey]));

  parentRow.appendChild(collapseBtn);
  root.append(parentRow, childrenContainer);
  return { root, parentCheckbox: parentRow.querySelector('input'), childrenContainer };
}

// Builds a single row. The checkbox sits inside its <label>, so the whole row is clickable.
function makeLayerRow({ label, checked, onToggle, rowClass, swatchColor }){
  const row = document.createElement('div');
  row.className = `layer-row ${rowClass}`;
  const labelEl = document.createElement('label');

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = checked;
  checkbox.addEventListener('change', () => onToggle(checkbox.checked));
  labelEl.appendChild(checkbox);

  if (swatchColor){
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.background = swatchColor;
    labelEl.appendChild(swatch);
  }
  const text = document.createElement('span');
  text.className = 'label-text';
  text.textContent = label;
  labelEl.appendChild(text);

  row.appendChild(labelEl);
  return row;
}

const layersToggleBtn = document.getElementById('layers-toggle-btn');

function setPanelOpen(open){
  document.body.classList.toggle('panel-open', open);
  layersToggleBtn.setAttribute('aria-expanded', String(open));
  layersToggleBtn.querySelector('.toggle-text').textContent = open ? 'إخفاء الطبقات' : 'الطبقات';
  if (open && compactLayout.matches) closePopup();
}
layersToggleBtn.addEventListener('click', () => setPanelOpen(!document.body.classList.contains('panel-open')));

// On small screens the panel covers much of the map, so touching anything else closes it.
document.addEventListener('pointerdown', (e) => {
  if (!compactLayout.matches || !document.body.classList.contains('panel-open')) return;
  if (e.target.closest('.side-panel, #layers-toggle-btn')) return;
  setPanelOpen(false);
});

/* ================================================================
   RISALA MODE (white background, places at the Risala coordinates)
   ================================================================ */
const risalaModeButton = document.getElementById('risala-mode-btn');

function setRisalaMode(active){
  risalaModeActive = active;
  closePopup();
  closeSearchResults();
  setHovered(null);

  setSatelliteVisibility(!active && satelliteWanted);
  if (geoPlacesNowController) geoPlacesNowController.setVisible(!active && geoPlacesWanted);
  if (arabicLinesController) arabicLinesController.setRisalaMode(active);
  subLayerGroup.setVisible(active);
  document.body.classList.toggle('risala-mode', active);
  buildPanels();

  risalaModeButton.classList.toggle('is-active', active);
  risalaModeButton.setAttribute('aria-pressed', String(active));
  risalaModeButton.querySelector('.btn-text').textContent = active
    ? 'العودة إلى الخريطة'
    : 'المواقع حسب الرسالة الشريفة';

  // The same place can be far away in the other mode: never leave the user on an empty map.
  const extent = map.getView().calculateExtent(map.getSize());
  if (!getActiveFeatures().some(f => ol.extent.containsCoordinate(extent, f.getGeometry().getCoordinates()))){
    fitToPlaces();
  }
}
risalaModeButton.addEventListener('click', () => setRisalaMode(!risalaModeActive));

/* ================================================================
   MAP SEARCH
   Searches the place names of the active map mode, then moves to the
   selected place and opens its card.
   ================================================================ */
const mapSearchEl = document.getElementById('map-search');
const mapSearchInput = document.getElementById('map-search-input');
const mapSearchClear = document.getElementById('map-search-clear');
const mapSearchResults = document.getElementById('map-search-results');
let mapSearchMatches = [];
let mapSearchActive = 0;

// Ignores tashkeel, tatweel and the usual letter variants (أ/ا, ى/ي, ة/ه).
function normalizeSearchText(value){
  return String(value || '')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

function closeSearchResults(){
  mapSearchResults.classList.remove('open');
  mapSearchResults.innerHTML = '';
  mapSearchInput.setAttribute('aria-expanded', 'false');
  mapSearchMatches = [];
}

function renderSearchResults(){
  const query = normalizeSearchText(mapSearchInput.value);
  mapSearchEl.classList.toggle('has-value', Boolean(mapSearchInput.value));
  if (!query){
    closeSearchResults();
    return;
  }

  // Names that start with the query come first.
  mapSearchMatches = getActiveFeatures()
    .map((feature) => ({ feature, at: normalizeSearchText(feature.get('Name')).indexOf(query) }))
    .filter((m) => m.at >= 0)
    .sort((a, b) => (a.at > 0) - (b.at > 0))
    .slice(0, 10)
    .map((m) => m.feature);
  mapSearchResults.innerHTML = '';

  if (!mapSearchMatches.length){
    const empty = document.createElement('div');
    empty.className = 'map-search-empty';
    empty.textContent = 'لا توجد نتائج مشابهة';
    mapSearchResults.appendChild(empty);
  }
  mapSearchMatches.forEach((feature, index) => {
    const option = document.createElement('button');
    option.type = 'button';
    option.tabIndex = -1;
    option.className = 'map-search-option';
    option.setAttribute('role', 'option');
    option.dataset.index = String(index);
    option.textContent = feature.get('Name') || '—';
    const small = document.createElement('small');
    small.textContent = feature.get('SubLayer') || '';
    option.appendChild(small);
    mapSearchResults.appendChild(option);
  });
  setActiveOption(0);
  mapSearchResults.classList.add('open');
  mapSearchInput.setAttribute('aria-expanded', 'true');
}

function setActiveOption(index){
  mapSearchActive = index;
  mapSearchResults.querySelectorAll('.map-search-option').forEach((option, i) => {
    option.classList.toggle('active', i === index);
    option.setAttribute('aria-selected', String(i === index));
    if (i === index) option.scrollIntoView({ block: 'nearest' });
  });
}

// A search result may belong to a layer that was switched off in the panel.
function ensurePlaceVisible(feature){
  const layers = risalaModeActive ? subLayerGroup.getLayers().getArray() : geoPlacesNowController.getSubLayers();
  const layer = layers.find((l) => l.getSource().hasFeature(feature));
  if (layer) layer.setVisible(true);
  if (!risalaModeActive){
    geoPlacesWanted = true;
    geoPlacesNowController.setVisible(true);
  }
  buildPanels();
}

function selectSearchFeature(feature){
  mapSearchInput.value = feature.get('Name') || '';
  mapSearchEl.classList.add('has-value');
  closeSearchResults();
  mapSearchInput.blur(); // hides the on-screen keyboard
  ensurePlaceVisible(feature);
  openPopup(feature);
  centerOnPlace(feature, Math.max(map.getView().getZoom() || 0, 7));
}

mapSearchInput.addEventListener('input', renderSearchResults);
mapSearchInput.addEventListener('focus', renderSearchResults);
mapSearchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape'){
    event.stopPropagation();
    closeSearchResults();
    mapSearchInput.blur();
  } else if (mapSearchMatches.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')){
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    setActiveOption((mapSearchActive + step + mapSearchMatches.length) % mapSearchMatches.length);
  } else if (event.key === 'Enter' && mapSearchMatches.length){
    event.preventDefault();
    selectSearchFeature(mapSearchMatches[mapSearchActive]);
  }
});
mapSearchResults.addEventListener('click', (event) => {
  const option = event.target.closest('.map-search-option');
  if (option) selectSearchFeature(mapSearchMatches[Number(option.dataset.index)]);
});
mapSearchClear.addEventListener('click', () => {
  mapSearchInput.value = '';
  renderSearchResults();
  mapSearchInput.focus();
});
document.addEventListener('pointerdown', (event) => {
  if (!mapSearchEl.contains(event.target)) closeSearchResults();
});

/* ================================================================
   MAP POINTER INTERACTION
   ================================================================ */
const mapTargetEl = map.getTargetElement();
const isMeasuring = () => Boolean(measureController && measureController.isActive());

function placeAtPixel(pixel, hitTolerance){
  return map.forEachFeatureAtPixel(pixel, (feature) => {
    // The enlarged copy counts as its place, so the hover holds while the name grows.
    const place = feature.get('place');
    if (!place) return feature;
    return place === hoveredFeature || place === selectedFeature ? place : null;
  }, {
    hitTolerance,
    layerFilter: (layer) => layer.get('isPlaceLayer') === true || layer.get('isHighlightLayer') === true
  }) || null;
}

map.on('pointermove', (evt) => {
  if (evt.dragging || evt.originalEvent.pointerType === 'touch') return;
  const hit = isMeasuring() ? null : placeAtPixel(evt.pixel, 4);
  setHovered(hit);
  mapTargetEl.classList.toggle('feature-hover', Boolean(hit));
});
map.getViewport().addEventListener('pointerleave', () => setHovered(null));

// 'click' rather than 'singleclick': no 250 ms wait before the card opens.
map.on('click', (evt) => {
  if (isMeasuring()) return;
  const touch = evt.originalEvent.pointerType === 'touch';
  const feature = placeAtPixel(evt.pixel, touch ? 12 : 4);
  if (!feature){
    closePopup();
    return;
  }
  openPopup(feature);
  // Move the map only when the card would hide the place.
  const [w, h] = map.getSize();
  const area = getCoveredArea();
  if ((area[1] && evt.pixel[0] > w - area[1] - 90) || evt.pixel[1] > h - area[2] - 20){
    centerOnPlace(feature, map.getView().getZoom());
  }
});

document.getElementById('measure-toggle-btn').addEventListener('click', () => {
  closePopup();
  setHovered(null);
});

/* ================================================================
   PLACE CARD
   ================================================================ */
const popupEl = document.getElementById('feature-popup');
const popupPeekEl = document.getElementById('popup-peek');
const popupInfoEl = document.getElementById('popup-info');

function isPopupOpen(){
  return popupEl.classList.contains('open');
}

function renderPopupInfo(feature){
  const html = geoHamishInfo && geoHamishInfo.get(normalizePlaceName(feature.get('Name')));
  if (html) popupInfoEl.innerHTML = sanitizeInfoHtml(html);
  else if (geoHamishLoading) popupInfoEl.textContent = 'جارٍ تحميل المعلومات…';
  else popupInfoEl.textContent = feature.get('Information') || LABELS.noInfo;
  popupInfoEl.scrollTop = 0;
}

function openPopup(feature){
  const color = feature.get('Pincolor');
  popupEl.style.setProperty('--pin', color);
  popupEl.style.setProperty('--pin-text', getReadableTextColor(color));
  document.getElementById('popup-name').textContent = feature.get('Name') || '—';
  document.getElementById('popup-sublayer').textContent = feature.get('SubLayer') || '—';
  document.getElementById('popup-lat').textContent = feature.get('Latitude') || '—';
  document.getElementById('popup-longorg').textContent = feature.get('LongORG') || '—';

  loadGeoHamishInfo(); // no-op when loaded; retries after a failure
  renderPopupInfo(feature);
  setSelected(feature);
  if (compactLayout.matches) setPanelOpen(false);

  setSheetExpanded(false);
  popupEl.classList.add('open');
  document.body.classList.add('popup-open');
}

function closePopup(){
  if (!isPopupOpen()) return;
  popupEl.classList.remove('open', 'expanded');
  document.body.classList.remove('popup-open');
  setSelected(null);
}

function setSheetExpanded(expanded){
  popupEl.classList.toggle('expanded', expanded);
}

// The collapsed sheet shows exactly the header block, whatever the length of the name.
new ResizeObserver(() => {
  popupEl.style.setProperty('--peek', popupPeekEl.offsetHeight + 'px');
}).observe(popupPeekEl);

document.getElementById('popup-lat-label').textContent = LABELS.Latitude;
document.getElementById('popup-longorg-label').textContent = LABELS.LongORG;
document.getElementById('popup-close-btn').addEventListener('click', closePopup);

// Phones: tap or drag the header to open / collapse / dismiss the sheet.
let sheetDrag = null;
popupPeekEl.addEventListener('pointerdown', (e) => {
  if (!phoneLayout.matches || !e.isPrimary || e.target.closest('button')) return;
  const hidden = popupEl.offsetHeight - popupPeekEl.offsetHeight;
  sheetDrag = { y: e.clientY, dy: 0, base: popupEl.classList.contains('expanded') ? 0 : hidden };
  popupPeekEl.setPointerCapture(e.pointerId);
});
popupPeekEl.addEventListener('pointermove', (e) => {
  if (!sheetDrag || !e.isPrimary) return;
  sheetDrag.dy = e.clientY - sheetDrag.y;
  if (Math.abs(sheetDrag.dy) < 6) return;
  popupEl.classList.add('dragging');
  popupEl.style.transform = `translateY(${Math.max(0, sheetDrag.base + sheetDrag.dy)}px)`;
});
function endSheetDrag(cancelled){
  if (!sheetDrag) return;
  const { dy } = sheetDrag;
  const expanded = popupEl.classList.contains('expanded');
  sheetDrag = null;
  popupEl.classList.remove('dragging');
  popupEl.style.transform = '';
  if (cancelled) return;
  if (Math.abs(dy) < 6) setSheetExpanded(!expanded);
  else if (dy < -40) setSheetExpanded(true);
  else if (dy > 40 && expanded) setSheetExpanded(false);
  else if (dy > 40) closePopup();
}
popupPeekEl.addEventListener('pointerup', () => endSheetDrag(false));
popupPeekEl.addEventListener('pointercancel', () => endSheetDrag(true));

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (isPopupOpen()) closePopup();
  else setPanelOpen(false);
});

setSatelliteVisibility(true);
start();
