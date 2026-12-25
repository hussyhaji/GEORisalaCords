/* ================================================================
   CONFIGURATION
   Centralised, easy-to-edit constants: card vocabulary, CSV path,
   basemap URL, and a few style knobs. Change these, not the logic.
   ================================================================ */

// Supabase table holding the former RisalaCoordinates.csv data (publishable key, read-only via RLS).
const SUPABASE_URL = 'https://yrlpnxinqtugjzmrzidd.supabase.co';
const SUPABASE_KEY = 'sb_publishable_MvInXUZZezxug9fnbdp1MQ_7QrRGtok';
const SUPABASE_TABLE = 'RisalaCoordinates';
const GEOHAMISH_TABLE = 'GeoHamish';

// Display labels for the popup card — rename here to change vocabulary
// anywhere in the UI without touching the rendering logic below.
const LABELS = {
  header: {
    name: 'Name',
    sublayer: 'Category'
  },
  mini: {
    Latitude: 'العرض حسب الرسالة الشريفة',
    Longitude: 'Longitude',
    LongORG: 'الطول حسب الرسالة الشريفة'
  },
  info: ''
};

// Google Satellite (no labels) XYZ endpoint. "lyrs=s" = satellite only.
const BASEMAP_URL = 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}';

// Marker / label style tuning.
const BASE_RADIUS = 7;          // px, un-hovered pin radius
const BASE_FONT_SIZE = 12;      // px, un-hovered label size
const HOVER_SCALE = 1.45;       // scale multiplier applied on hover
const ANIM_EASE = 0.22;         // 0-1, higher = snappier hover animation
const ZOOM_REF_MIN = 2;         // map zoom considered "fully zoomed out"
const ZOOM_REF_MAX = 16;        // map zoom considered "fully zoomed in"
const ZOOM_SCALE_MIN = 0.2;    // tiny symbols/labels at far zoom-out
const ZOOM_SCALE_MAX = 3;     // enlarged symbols/labels when zoomed in
const MIN_RENDERED_FONT = 4;    // keep text drawable at very small sizes

// Label offset used by default when no adjust value is provided.
const BASE_LABEL_OFFSET_Y = -16;

function getLabelPlacement(adjustRaw, scale){
  const adjust = String(adjustRaw || '').trim().toLowerCase();
  const offset = 16 * scale;

  if (adjust === 'left'){
    return {
      offsetX: -offset,
      offsetY: -(8 * scale),
      textAlign: 'right'
    };
  }

  if (adjust === 'right'){
    return {
      offsetX: offset,
      offsetY: -(8 * scale),
      textAlign: 'left'
    };
  }

  if (adjust === 'down' || adjust === 'bottom'){
    return {
      offsetX: 0,
      offsetY: (16 * scale) + BASE_RADIUS,
      textAlign: 'center'
    };
  }

  if (adjust === 'up' || adjust === 'top'){
    return {
      offsetX: 0,
      offsetY: -(24 * scale) - BASE_RADIUS,
      textAlign: 'center'
    };
  }

  return {
    offsetX: 0,
    offsetY: (BASE_LABEL_OFFSET_Y * scale) - BASE_RADIUS,
    textAlign: 'center'
  };
}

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

// --- Basemap: Google Satellite, no labels ---------------------------------
const satelliteLayer = new ol.layer.Tile({
  source: new ol.source.XYZ({
    url: BASEMAP_URL,
    attributions: '© Google',
    maxZoom: 20
  }),
  properties: { title: 'Google Satellite', isBasemap: true }
});
satelliteLayer.setZIndex(0);

// --- Map object -------------------------------------------------------------
const map = new ol.Map({
  target: 'map',
  layers: [satelliteLayer], // vector sublayers are added after CSV parsing
  view: new ol.View({
    center: ol.proj.fromLonLat([0, 20]), // temporary; refit after data loads
    zoom: 3
  }),
  controls: ol.control.defaults.defaults({
    zoom: false,
    attributionOptions: { collapsible: true }
  })
});

function setSatelliteVisibility(visible){
  satelliteLayer.setVisible(visible);

  const targetEl = map.getTargetElement();
  if (targetEl){
    targetEl.style.backgroundColor = visible ? '#0d1117' : '#ffffff';
  }

  if (graticuleController && typeof graticuleController.setLineColor === 'function'){
    graticuleController.setLineColor(!visible);
  }
}

function clamp(value, min, max){
  return Math.min(max, Math.max(min, value));
}

function getZoomResponsiveScale(resolution){
  const view = map.getView();
  const zoom = (typeof resolution === 'number')
    ? view.getZoomForResolution(resolution)
    : view.getZoom();

  const safeZoom = Number.isFinite(zoom) ? zoom : ZOOM_REF_MIN;
  const t = clamp(
    (safeZoom - ZOOM_REF_MIN) / (ZOOM_REF_MAX - ZOOM_REF_MIN),
    0,
    1
  );

  return ZOOM_SCALE_MIN + ((ZOOM_SCALE_MAX - ZOOM_SCALE_MIN) * t);
}

/* ================================================================
   HOVER ANIMATION ENGINE
   Each feature carries an 'anim_scale' property (default 1). On
   hover we ease it towards HOVER_SCALE; on hover-out we ease it
   back to 1. The style function below reads this property so the
   marker + label visually "grow" smoothly rather than snapping.
   ================================================================ */
const animTargets = {}; // uid -> { feature, target }
let rafId = null;

function setAnimTarget(feature, target){
  const uid = ol.util.getUid(feature);
  animTargets[uid] = { feature, target };
  if (!rafId) rafId = requestAnimationFrame(stepAnimation);
}

function stepAnimation(){
  let stillAnimating = false;
  for (const uid in animTargets){
    const { feature, target } = animTargets[uid];
    const current = feature.get('anim_scale') ?? 1;
    const diff = target - current;
    if (Math.abs(diff) < 0.01){
      feature.set('anim_scale', target);
      delete animTargets[uid];
    } else {
      feature.set('anim_scale', current + diff * ANIM_EASE); // triggers re-render
      stillAnimating = true;
    }
  }
  rafId = stillAnimating ? requestAnimationFrame(stepAnimation) : null;
}

/* ================================================================
   FEATURE STYLE FUNCTION
   Pin colour comes from the CSV "Pincolor" column. Label text is
   black on a semi-transparent white background so it stays legible
   over the satellite imagery.
   ================================================================ */
function featureStyle(feature, resolution){
  const animScale = feature.get('anim_scale') ?? 1;
  const zoomScale = getZoomResponsiveScale(resolution);
  const scale = animScale * zoomScale;
  const pinColor = normalizeColor(feature.get('Pincolor'), feature.get('color'));
  const name = feature.get('Name') || '';
  const labelPlacement = getLabelPlacement(feature.get('adjust'), scale);

  return new ol.style.Style({
    image: new ol.style.Circle({
      radius: BASE_RADIUS * scale,
      fill: new ol.style.Fill({ color: pinColor }),
      stroke: new ol.style.Stroke({ color: '#ffffff', width: 2 })
    }),
    text: new ol.style.Text({
      text: name,
      font: `700 ${Math.max(MIN_RENDERED_FONT, Math.round(BASE_FONT_SIZE * scale))}px Amiri, serif`,
      fill: new ol.style.Fill({ color: '#000000' }),           // black text
      stroke: new ol.style.Stroke({ color: '#ffffff', width: 3 }),
      backgroundFill: new ol.style.Fill({ color: 'rgba(255,255,255,0.5)' }), // white 50% bg
      padding: [3, 6, 3, 6],
      offsetX: labelPlacement.offsetX,
      offsetY: labelPlacement.offsetY,
      textAlign: labelPlacement.textAlign
    }),
    zIndex: scale // larger/hovered feature draws above neighbours
  });
}

/* ================================================================
   CSV LOADING + PARSING (PapaParse)
   Rows are grouped by "SubLayer" into one ol.layer.Vector per group,
   all nested inside a parent ol.layer.Group named "RisalaCoordinates".
   ================================================================ */
const subLayerGroup = new ol.layer.Group({
  properties: { title: 'RisalaCoordinates' },
  layers: []
});
subLayerGroup.setVisible(false);
subLayerGroup.setZIndex(10);
map.addLayer(subLayerGroup);

let boundariesController = null;
let graticuleController = null;
let geoPlacesNowController = null;
let arabicLinesController = null;
let measureController = null;
const panelCollapseState = {
  geoPlacesNow: false
};

if (typeof window.initMapGraticule === 'function'){
  graticuleController = window.initMapGraticule({ map });
}

if (typeof window.initArabicLinesLayer === 'function'){
  arabicLinesController = window.initArabicLinesLayer({ map });
}

setSatelliteVisibility(satelliteLayer.getVisible());

if (typeof window.initMapMeasure === 'function'){
  measureController = window.initMapMeasure({ map });
}

const sourceExtentFeatures = []; // used to fit the view once loaded
let geoHamishInfo = new Map();

async function fetchSupabaseRows(table = SUPABASE_TABLE, order = 'Srno.asc'){
  const pageSize = 1000;
  const all = [];
  for (let from = 0; ; from += pageSize){
    const url = SUPABASE_URL + '/rest/v1/' + encodeURIComponent(table) +
      '?select=*' + (order ? '&order=' + order : '') + '&limit=' + pageSize + '&offset=' + from;
    const res = await fetch(url, { headers: { apikey: SUPABASE_KEY } });
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${await res.text()}`);
    const page = await res.json();
    all.push(...page);
    if (page.length < pageSize) break;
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
function normalizePlaceName(s){
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

function findGeoHamishInfo(name){
  return geoHamishInfo.get(normalizePlaceName(name)) || '';
}

async function fetchGeoHamishInfo(){
  const map = new Map();
  try{
    const rows = await fetchSupabaseRows(GEOHAMISH_TABLE, '');
    rows.forEach(r => {
      const key = normalizePlaceName(r['الموقع']);
      const html = r['المعلومات'];
      if (!key || !html.trim()) return;
      map.set(key, map.has(key) ? map.get(key) + '<br><br>' + html : html);
    });
  }catch(err){
    console.warn('GeoHamish load error (popups fall back to default info):', err);
  }
  return map;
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

// Loading bar: fills toward 90% while the data downloads, hits 100% when it's in, then the
// overlay fades out. First visit of the day holds the scene for a short minimum so the
// animation is seen; returning visitors only wait for the actual data.
const LOADING_SEEN_KEY = 'geo.loadingSeen';
const LOADING_FIRST_MIN_MS = 1500;
const LOADING_RAMP_MS = 1800;
let loadingSeenRecently = false;
try {
  loadingSeenRecently = Date.now() - Number(localStorage.getItem(LOADING_SEEN_KEY) || 0) < 24 * 3600 * 1000;
  localStorage.setItem(LOADING_SEEN_KEY, String(Date.now()));
} catch (e) {}
const LOADING_MIN_MS = loadingSeenRecently ? 0 : LOADING_FIRST_MIN_MS;
const loadingStart = Date.now();
const ldFill = document.getElementById('ld-fill');
const ldPct = document.getElementById('ld-pct');
let ldValue = 0;
function setLoadingProgress(v){
  ldValue = Math.max(ldValue, Math.min(100, v));
  if (ldFill) ldFill.style.width = ldValue + '%';
  if (ldPct) ldPct.textContent = Math.round(ldValue) + '%';
}
const ldTimer = setInterval(() => {
  setLoadingProgress(Math.min(90, (Date.now() - loadingStart) / LOADING_RAMP_MS * 90));
}, 100);

Promise.all([fetchSupabaseRows(), fetchGeoHamishInfo()]).then(([rows, infoMap]) => {
  geoHamishInfo = infoMap;
  buildLayersFromRows(rows);
  const wait = Math.max(0, LOADING_MIN_MS - (Date.now() - loadingStart));
  setTimeout(() => {
    clearInterval(ldTimer);
    setLoadingProgress(100);
    setTimeout(() => document.getElementById('loading-overlay').classList.add('hidden'), loadingSeenRecently ? 120 : 300);
  }, wait);
}).catch(err => {
  clearInterval(ldTimer);
  console.error('Supabase load error:', err);
  document.getElementById('loading-overlay').innerHTML =
    `<div style="max-width:320px;text-align:center;">
       Could not load table <b>${SUPABASE_TABLE}</b> from Supabase.<br>
       Check that the SQL import was run and the read policy exists.
     </div>`;
});

function buildLayersFromRows(rows){
  if (!geoPlacesNowController && typeof window.initGeoPlacesNow === 'function'){
    geoPlacesNowController = window.initGeoPlacesNow({
      map,
      rows,
      normalizeColor,
      getInfoHtml: findGeoHamishInfo,
      getZoomResponsiveScale
    });
  }

  // Group raw CSV rows by their SubLayer value.
  const groups = {};
  const orderedSubLayerNames = [];
  rows.forEach(row => {
    const lat = parseFloat(row.Latitude);
    const lon = parseFloat(row.Longitude);
    const risalaLon = parseFloat(row.LongORG);
    if (Number.isNaN(lat) || Number.isNaN(lon)) return; // skip malformed rows

    const sub = (row.SubLayer && row.SubLayer.trim()) || 'Uncategorised';
    if (!groups[sub]){
      groups[sub] = [];
      orderedSubLayerNames.push(sub);
    }

    const feature = new ol.Feature({
      geometry: new ol.geom.Point(ol.proj.fromLonLat([lon, lat]))
    });
    feature.setProperties({
      Name: row.Name,
      Latitude: row.Latitude,
      Longitude: row.Longitude,
      LongORG: row.LongORG,
      originalLatitude: lat,
      originalLongitude: lon,
      risalaLatitude: lat,
      risalaLongitude: Number.isNaN(risalaLon) ? lon : risalaLon,
      SubLayer: sub,
      Information: row.Information,
      InformationHtml: findGeoHamishInfo(row.Name),
      Pincolor: normalizeColor(row.Pincolor, row.color),
      color: row.color,
      adjust: row.adjust,
      anim_scale: 1
    });
    groups[sub].push(feature);
    sourceExtentFeatures.push(feature);
  });

  // One vector layer per SubLayer, all parented under subLayerGroup.
  const pointLayers = [];
  orderedSubLayerNames.forEach(subName => {
    const vectorLayer = new ol.layer.Vector({
      source: new ol.source.Vector({ features: groups[subName] }),
      style: featureStyle,
      properties: { title: subName, isSubLayer: true }
    });
    pointLayers.push(vectorLayer);
    subLayerGroup.getLayers().push(vectorLayer);
  });

  if (typeof window.initAqaleemBoundaries === 'function'){
    boundariesController = window.initAqaleemBoundaries({
      map,
      subLayerGroup,
      normalizeColor,
      pointLayers
    });
  }

  buildLayerPanel();
  buildRisalaModePanel();
  document.getElementById('map-search-input').disabled = false;

  // Fit the view to all loaded points with extra breathing room.
  if (sourceExtentFeatures.length){
    const extent = ol.extent.boundingExtent(
      sourceExtentFeatures.map(f => f.getGeometry().getCoordinates())
    );
    map.getView().fit(extent, { padding: [90, 90, 260, 90], maxZoom: 4, duration: 500 });
  }
}

/* ================================================================
  LAYER CONTROL PANEL (tree of checkboxes)
  GeoPlaces NOW (parent) -> individual SubLayers (children)
  Google Satellite basemap gets its own top-level checkbox.
   ================================================================ */
function buildLayerPanel(){
  const tree = document.getElementById('layer-tree');
  tree.innerHTML = '';

  function ensureParentVisible(parentCheckbox, setParentVisible){
    parentCheckbox.checked = true;
    setParentVisible(true);
  }

  if (geoPlacesNowController && geoPlacesNowController.layer){
    const geoChildControllers = [];
    const geoGroup = makeCollapsibleLayerGroup({
      label: 'GeoPlaces NOW',
      checked: geoPlacesNowController.getVisible(),
      onToggle: (checked) => geoPlacesNowController.setVisible(checked),
      swatchColor: normalizeColor(geoPlacesNowController.getFirstColor(), '#06202B'),
      collapseKey: 'geoPlacesNow'
    });
    geoGroup.root.classList.add('geo-places-now-group');

    const geoSubLayers = geoPlacesNowController.getSubLayers();
    geoSubLayers.forEach((layer) => {
      const swatchColor = firstPinColor(layer) || '#06202B';
      const row = makeLayerRow({
        label: layer.get('title'),
        checked: layer.getVisible(),
        onToggle: (checked) => {
          layer.setVisible(checked);
          if (checked){
            ensureParentVisible(geoGroup.parentCheckbox, (visible) => geoPlacesNowController.setVisible(visible));
          }
        },
        rowClass: 'child',
        swatchColor
      });
      const checkbox = row.querySelector('input');
      geoChildControllers.push({
        checkbox,
        setVisible: (visible) => layer.setVisible(visible)
      });
      geoGroup.childrenContainer.appendChild(row);
    });

    geoGroup.parentCheckbox.addEventListener('change', (e) => {
      const checked = e.target.checked;
      geoChildControllers.forEach((child) => {
        child.checkbox.checked = checked;
        child.setVisible(checked);
      });
    });

    tree.appendChild(geoGroup.root);
  }

  // --- Basemap row (last in panel list) ---
  if (graticuleController && graticuleController.layer){
    tree.appendChild(makeLayerRow({
      label: 'خطوط الطول والعرض',
      checked: graticuleController.getVisible(),
      onToggle: (checked) => graticuleController.setVisible(checked),
      rowClass: 'parent',
      swatchColor: graticuleController.getSwatchColor()
    }));
  }

  if (arabicLinesController && arabicLinesController.layer){
    tree.appendChild(makeLayerRow({
      label: 'الخطوط',
      checked: arabicLinesController.getVisible(),
      onToggle: (checked) => arabicLinesController.setVisible(checked),
      rowClass: 'parent',
      swatchColor: arabicLinesController.getSwatchColor()
    }));
  }

  tree.appendChild(makeLayerRow({
    label: 'Google Satellite',
    checked: satelliteLayer.getVisible(),
    onToggle: (checked) => {
      if (!risalaModeActive) setSatelliteVisibility(checked);
    },
    rowClass: 'parent'
  }));
}

function buildRisalaModePanel(){
  const tree = document.getElementById('risala-mode-tree');
  if (!tree) return;
  tree.innerHTML = '';

  subLayerGroup.getLayers().forEach((layer) => {
    if (layer.get('isBoundaryLayer')) return;

    tree.appendChild(makeLayerRow({
      label: layer.get('title'),
      checked: layer.getVisible(),
      onToggle: (checked) => layer.setVisible(checked),
      rowClass: 'child',
      swatchColor: firstPinColor(layer) || '#8B7FD1'
    }));
  });
}

function setRisalaPointCoordinates(useRisalaCoordinates, fitView = true){
  const features = [];

  subLayerGroup.getLayers().forEach((layer) => {
    if (layer.get('isBoundaryLayer') || !layer.getSource) return;

    layer.getSource().getFeatures().forEach((feature) => {
      const latitude = useRisalaCoordinates
        ? feature.get('risalaLatitude')
        : feature.get('originalLatitude');
      const longitude = useRisalaCoordinates
        ? feature.get('risalaLongitude')
        : feature.get('originalLongitude');

      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

      feature.setGeometry(new ol.geom.Point(
        ol.proj.fromLonLat([longitude, latitude])
      ));
      features.push(feature);
    });
  });

  if (features.length && fitView){
    const extent = ol.extent.boundingExtent(
      features.map(feature => feature.getGeometry().getCoordinates())
    );
    map.getView().fit(extent, {
      padding: [90, 90, 260, 90],
      maxZoom: 4,
      duration: 500
    });
  }
}

const risalaModeButton = document.getElementById('risala-mode-btn');
let risalaModeActive = false;

function setRisalaMode(active){
  risalaModeActive = Boolean(active);
  setSatelliteVisibility(!risalaModeActive);
  if (geoPlacesNowController && typeof geoPlacesNowController.setVisible === 'function'){
    geoPlacesNowController.setVisible(!risalaModeActive);
  }
  setRisalaPointCoordinates(risalaModeActive, false);
  if (arabicLinesController && typeof arabicLinesController.setRisalaMode === 'function'){
    arabicLinesController.setRisalaMode(risalaModeActive);
    if (arabicLinesController.secondaryLayer){
      arabicLinesController.secondaryLayer.setVisible(!risalaModeActive);
    }
  }
  const satelliteCheckbox = document.getElementById('layer-cb-Google-Satellite');
  if (satelliteCheckbox) satelliteCheckbox.checked = !risalaModeActive;
  subLayerGroup.setVisible(risalaModeActive);
  document.body.classList.toggle('risala-mode', risalaModeActive);
  map.render();
  risalaModeButton.classList.toggle('is-active', risalaModeActive);
  risalaModeButton.setAttribute('aria-pressed', String(risalaModeActive));
  risalaModeButton.querySelector('.btn-text').textContent = risalaModeActive
    ? 'العودة إلى الخريطة'
    : 'المواقع حسب الرسالة الشريفة';
  risalaModeButton.title = risalaModeActive
    ? 'العودة إلى خلفية Google'
    : 'عرض RisalaCoordinates بخلفية بيضاء';
  closePopup();
}

risalaModeButton.addEventListener('click', () => setRisalaMode(!risalaModeActive));

/* ================================================================
   MAP SEARCH
   Search the feature names belonging to the active map mode, then
   move to the selected point and reuse the existing popup card.
   ================================================================ */
const mapSearchEl = document.getElementById('map-search');
const mapSearchInput = document.getElementById('map-search-input');
const mapSearchClear = document.getElementById('map-search-clear');
const mapSearchResults = document.getElementById('map-search-results');
let mapSearchMatches = [];

function getGeoPlacesSearchFeatures(){
  const features = [];
  const layerGroup = geoPlacesNowController && geoPlacesNowController.layer;
  if (!layerGroup || typeof layerGroup.getLayers !== 'function') return features;

  layerGroup.getLayers().forEach((layer) => {
    if (!layer.getSource || !layer.getSource().getFeatures) return;
    features.push(...layer.getSource().getFeatures());
  });
  return features;
}

function getSearchFeatures(){
  return risalaModeActive ? sourceExtentFeatures : getGeoPlacesSearchFeatures();
}

function normalizeSearchText(value){
  return String(value || '').trim().toLocaleLowerCase();
}

function closeSearchResults(){
  mapSearchResults.classList.remove('open');
  mapSearchResults.innerHTML = '';
  mapSearchMatches = [];
}

function renderSearchResults(){
  const query = normalizeSearchText(mapSearchInput.value);
  mapSearchEl.classList.toggle('has-value', Boolean(query));

  if (!query){
    closeSearchResults();
    return;
  }

  const matches = getSearchFeatures()
    .filter((feature) => normalizeSearchText(feature.get('Name')).includes(query))
    .slice(0, 10);

  mapSearchMatches = matches;
  mapSearchResults.innerHTML = '';

  if (!matches.length){
    const empty = document.createElement('div');
    empty.className = 'map-search-empty';
    empty.textContent = 'لا توجد نتائج مشابهة';
    mapSearchResults.appendChild(empty);
  } else {
    matches.forEach((feature, index) => {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'map-search-option';
      option.setAttribute('role', 'option');
      option.dataset.index = String(index);
      option.textContent = feature.get('Name') || '—';
      mapSearchResults.appendChild(option);
    });
  }

  mapSearchResults.classList.add('open');
}

function selectSearchFeature(feature){
  if (!feature || !feature.getGeometry()) return;

  const coordinates = feature.getGeometry().getCoordinates();
  const currentZoom = map.getView().getZoom() || 0;
  map.getView().animate({
    center: coordinates,
    zoom: Math.max(currentZoom, 7),
    duration: 550
  });

  mapSearchInput.value = feature.get('Name') || '';
  mapSearchEl.classList.add('has-value');
  closeSearchResults();
  openPopup(feature);
}

mapSearchInput.addEventListener('input', renderSearchResults);
mapSearchInput.addEventListener('focus', () => {
  if (mapSearchInput.value.trim()) renderSearchResults();
});
mapSearchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Escape'){
    closeSearchResults();
    mapSearchInput.blur();
  }
  if (event.key === 'Enter' && mapSearchMatches.length){
    event.preventDefault();
    selectSearchFeature(mapSearchMatches[0]);
  }
});

mapSearchResults.addEventListener('click', (event) => {
  const option = event.target.closest('.map-search-option');
  if (!option) return;
  selectSearchFeature(mapSearchMatches[Number(option.dataset.index)]);
});

mapSearchClear.addEventListener('click', () => {
  mapSearchInput.value = '';
  mapSearchInput.focus();
  closeSearchResults();
  mapSearchEl.classList.remove('has-value');
});

document.addEventListener('pointerdown', (event) => {
  if (!mapSearchEl.contains(event.target)) closeSearchResults();
});

// Pull one representative Pincolor from a sublayer, for the panel swatch.
function firstPinColor(layer){
  if (!layer || !layer.getSource) return null;
  const feats = layer.getSource().getFeatures();
  return feats.length ? normalizeColor(feats[0].get('Pincolor'), feats[0].get('color')) : null;
}

function makeCollapsibleLayerGroup({ label, checked, onToggle, swatchColor, collapseKey }){
  const root = document.createElement('div');
  root.className = 'layer-group';

  const parentRow = makeLayerRow({
    label,
    checked,
    onToggle,
    rowClass: 'parent',
    swatchColor
  });
  parentRow.classList.add('has-children');

  const collapseBtn = document.createElement('button');
  collapseBtn.type = 'button';
  collapseBtn.className = 'group-collapse-btn';
  collapseBtn.setAttribute('aria-label', `Toggle ${label} sublayers`);

  const childrenContainer = document.createElement('div');
  childrenContainer.className = 'layer-group-children';

  const isCollapsed = Boolean(panelCollapseState[collapseKey]);
  root.classList.toggle('collapsed', isCollapsed);

  function syncCollapseVisual(){
    const collapsed = root.classList.contains('collapsed');
    collapseBtn.setAttribute('aria-expanded', String(!collapsed));
    collapseBtn.textContent = collapsed ? '▸' : '▾';
  }

  collapseBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    root.classList.toggle('collapsed');
    panelCollapseState[collapseKey] = root.classList.contains('collapsed');
    syncCollapseVisual();
  });

  syncCollapseVisual();

  parentRow.appendChild(collapseBtn);
  root.appendChild(parentRow);
  root.appendChild(childrenContainer);

  return {
    root,
    parentRow,
    parentCheckbox: parentRow.querySelector('input'),
    childrenContainer
  };
}

// Builds a single checkbox row element for the layer panel.
function makeLayerRow({ label, checked, onToggle, rowClass, swatchColor }){
  const row = document.createElement('div');
  row.className = `layer-row ${rowClass}`;

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = checked;
  const safeLabel = String(label)
    .replace(/\s+/g, '-')
    .replace(/[^\w\u0600-\u06FF-]/g, '');
  checkbox.id = `layer-cb-${safeLabel}`;
  checkbox.addEventListener('change', (e) => onToggle(e.target.checked));

  const labelEl = document.createElement('label');
  labelEl.textContent = label;

  row.appendChild(checkbox);
  if (swatchColor){
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.background = swatchColor;
    row.appendChild(swatch);
  }
  row.appendChild(labelEl);
  return row;
}

/* ================================================================
   HOVER INTERACTION
   Cursor -> pointer, and the hovered pin/label scales up smoothly
   via the animation engine defined above.
   ================================================================ */
let hoveredFeature = null;
const mapTargetEl = map.getTargetElement();

map.on('pointermove', (evt) => {
  if (evt.dragging) return;

  const hit = map.forEachFeatureAtPixel(
    evt.pixel,
    (feature, layer) => {
      if (!feature) return null;
      if (feature.get('isBoundaryZone')) return null;
      if (feature.get('isGuideLine')) return null;
      if (layer && layer.get && layer.get('isGraticuleLayer')) return null;
      return feature;
    },
    { hitTolerance: 4 }
  );

  if (hit !== hoveredFeature){
    if (hoveredFeature) setAnimTarget(hoveredFeature, 1);      // reset old
    if (hit) setAnimTarget(hit, HOVER_SCALE);                  // grow new
    hoveredFeature = hit || null;
  }

  mapTargetEl.classList.toggle('feature-hover', !!hit);
});

/* ================================================================
   CLICK INTERACTION -> BOTTOM DIALOGUE BOX
   ================================================================ */
const popupEl = document.getElementById('feature-popup');

map.on('singleclick', (evt) => {
  if (measureController && measureController.isActive && measureController.isActive()){
    closePopup();
    return;
  }

  const feature = map.forEachFeatureAtPixel(
    evt.pixel,
    (feature, layer) => {
      if (!feature) return null;
      if (feature.get('isBoundaryZone')) return null;
      if (feature.get('isGuideLine')) return null;
      if (layer && layer.get && layer.get('isGraticuleLayer')) return null;
      return feature;
    },
    { hitTolerance: 4 }
  );
  if (feature){
    openPopup(feature);
  }
});

function openPopup(feature){
  const layerColor = normalizeColor(feature.get('Pincolor'), feature.get('color'));
  const sublayerCard = document.getElementById('popup-sublayer-card');

  document.getElementById('popup-name').textContent = feature.get('Name') || '—';
  document.getElementById('popup-sublayer').textContent = feature.get('SubLayer') || '—';
  sublayerCard.style.backgroundColor = layerColor;
  sublayerCard.style.color = getReadableTextColor(layerColor);

  document.getElementById('popup-lat-label').textContent = LABELS.mini.Latitude;
  document.getElementById('popup-longorg-label').textContent = LABELS.mini.LongORG;
  document.getElementById('popup-lat').textContent = feature.get('Latitude') ?? '—';
  document.getElementById('popup-longorg').textContent = feature.get('LongORG') ?? '—';

  document.getElementById('popup-info-label').textContent = LABELS.info;
  const infoEl = document.getElementById('popup-info');
  const infoHtml = feature.get('InformationHtml');
  if (infoHtml){
    infoEl.innerHTML = sanitizeInfoHtml(infoHtml);
  }else{
    infoEl.textContent = feature.get('Information') || 'No further information available.';
  }

  // Tie the header's accent stripe to this feature's own pin colour.
  const header = document.querySelector('.popup-header');
  header.style.borderLeftColor = layerColor;

  popupEl.classList.remove('expanded');
  popupEl.classList.add('open');
}

function closePopup(){
  popupEl.classList.remove('open');
  popupEl.classList.remove('expanded');
}

document.getElementById('popup-close-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  closePopup();
});

document.querySelector('.popup-shell').addEventListener('click', () => {
  if (isMobileViewport() && !popupEl.classList.contains('expanded')){
    popupEl.classList.add('expanded');
  }
});

// Prevent clicks inside the popup card from bubbling to the map
// (so interacting with the card never pans/zooms the map underneath).
popupEl.addEventListener('click', (e) => e.stopPropagation());
popupEl.addEventListener('pointerdown', (e) => e.stopPropagation());

document.addEventListener('pointerdown', (e) => {
  if (!popupEl.classList.contains('open')) return;
  if (popupEl.contains(e.target)) return;
  closePopup();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closePopup();
});

/* ================================================================
   LAYERS PANEL TOGGLE
   Desktop: text button toggles show/hide.
   Mobile: 3-line button opens/closes layers panel.
   ================================================================ */
const MOBILE_BREAKPOINT = 768;
const layersToggleBtn = document.getElementById('layers-toggle-btn');
const layersToggleText = layersToggleBtn.querySelector('.toggle-text');
const layerPanelEl = document.getElementById('layer-panel');

function isMobileViewport(){
  return window.matchMedia(
    `(max-width: ${MOBILE_BREAKPOINT}px), (max-height: 600px) and (max-width: 1024px)`
  ).matches;
}

function isLayersPanelOpen(){
  return isMobileViewport()
    ? document.body.classList.contains(risalaModeActive
      ? 'layers-risala-mobile-open'
      : 'layers-mobile-open')
    : !document.body.classList.contains('layers-hidden');
}

function setLayersPanelOpen(open){
  if (isMobileViewport()){
    document.body.classList.toggle('layers-mobile-open', !risalaModeActive && open);
    document.body.classList.toggle('layers-risala-mobile-open', risalaModeActive && open);
  } else {
    document.body.classList.toggle('layers-hidden', !open);
  }
}

function syncLayersPanelState(){
  const isOpen = isLayersPanelOpen();

  layersToggleBtn.setAttribute('aria-expanded', String(isOpen));
  layersToggleBtn.title = isOpen ? 'إخفاء الطبقات' : 'إظهار الطبقات';
  layersToggleText.textContent = isOpen ? 'إخفاء الطبقات' : 'إظهار الطبقات';
}

layersToggleBtn.addEventListener('click', () => {
  setLayersPanelOpen(!isLayersPanelOpen());
  syncLayersPanelState();
});

document.addEventListener('pointerdown', (e) => {
  if (!isLayersPanelOpen()) return;
  const activePanelEl = risalaModeActive
    ? document.getElementById('risala-mode-panel')
    : layerPanelEl;
  if (activePanelEl.contains(e.target) || layersToggleBtn.contains(e.target)) return;

  setLayersPanelOpen(false);
  syncLayersPanelState();
});

window.addEventListener('resize', () => {
  if (isMobileViewport()){
    document.body.classList.remove('layers-hidden');
  } else {
    document.body.classList.remove('layers-mobile-open');
    document.body.classList.remove('layers-risala-mobile-open');
  }
  syncLayersPanelState();
});

// Start with layers panel hidden; user opens it with the toggle button.
if (isMobileViewport()){
  document.body.classList.remove('layers-mobile-open');
  document.body.classList.remove('layers-risala-mobile-open');
} else {
  document.body.classList.add('layers-hidden');
}

syncLayersPanelState();
