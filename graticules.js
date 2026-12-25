/* ================================================================
   GRATICULE LAYER
   Creates a clean, low-clutter latitude/longitude grid that can be
   toggled from the layer panel.
   ================================================================ */
(function(){
  const LIGHT_GRATICULE_COLOR = 'rgba(255, 255, 255, 0.28)';
  const DARK_GRATICULE_COLOR = 'rgba(0, 0, 0, 0.45)';

  function formatLat(lat){
    const abs = Math.abs(lat);
    const rounded = abs >= 10 ? abs.toFixed(0) : abs.toFixed(1);
    const dir = lat >= 0 ? 'N' : 'S';
    return `${rounded}°${dir}`;
  }

  function formatLon(lon){
    const abs = Math.abs(lon);
    const rounded = abs >= 10 ? abs.toFixed(0) : abs.toFixed(1);
    const dir = lon >= 0 ? 'E' : 'W';
    return `${rounded}°${dir}`;
  }

  window.initMapGraticule = function initMapGraticule(options){
    const map = options && options.map;
    if (!map || !window.ol || !ol.layer || !ol.layer.Graticule){
      return null;
    }

    // OpenLayers copies the label styles when the layer is created, so they cannot be recoloured
    // later: one grid for the satellite map, one for the white background, only one shown at a time.
    function makeGrid(theme){
      const labelStyle = (offset) => new ol.style.Text({
        font: '700 11px Amiri, serif',
        fill: new ol.style.Fill({ color: theme.text }),
        stroke: new ol.style.Stroke({ color: theme.halo, width: 1.2 }),
        backgroundFill: new ol.style.Fill({ color: theme.box }),
        padding: [1, 4, 1, 4],
        ...offset
      });

      // Limited intervals keep the grid readable and avoid heavy clutter.
      const grid = new ol.layer.Graticule({
        properties: { title: 'خطوط الطول والعرض', isGraticuleLayer: true },
        showLabels: true,
        lonLabelFormatter: formatLon,
        latLabelFormatter: formatLat,
        lonLabelStyle: labelStyle({ textBaseline: 'bottom', offsetY: -8 }),
        latLabelStyle: labelStyle({ textAlign: 'end', offsetX: -8 }),
        latLabelPosition: 0.99,
        lonLabelPosition: 0.02,
        visible: false,
        wrapX: true,
        targetSize: 170,
        intervals: [60, 30, 20, 10, 5, 2, 1, 0.5],
        strokeStyle: new ol.style.Stroke({ color: theme.line, width: 1, lineDash: [6, 6] })
      });
      grid.setZIndex(3);
      map.addLayer(grid);
      return grid;
    }

    const lightGrid = makeGrid({ line: LIGHT_GRATICULE_COLOR, text: '#ffffff', halo: 'rgba(0,0,0,0.45)', box: 'rgba(17,20,28,0.38)' });
    const darkGrid = makeGrid({ line: DARK_GRATICULE_COLOR, text: '#1f2933', halo: '#ffffff', box: 'rgba(255,255,255,0.85)' });
    let wanted = true;
    let dark = false;

    function sync(){
      lightGrid.setVisible(wanted && !dark);
      darkGrid.setVisible(wanted && dark);
    }

    function setVisible(visible){
      wanted = Boolean(visible);
      sync();
    }

    function toggle(){
      setVisible(!wanted);
    }

    function getVisible(){
      return wanted;
    }

    function getSwatchColor(){
      return 'rgba(255,255,255,0.85)';
    }

    function setLineColor(useDarkLines){
      dark = Boolean(useDarkLines);
      sync();
    }

    sync();

    return {
      setVisible,
      setLineColor,
      toggle,
      getVisible,
      getSwatchColor
    };
  };
})();
