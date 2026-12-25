/* ================================================================
   GEO PLACES NOW LAYER
   Builds a dedicated point layer from LatitudeNOW/LongitudeNOW with
   Name labels always visible and styled for contrast.
   ================================================================ */
(function(){
  function parseNowCoordinate(value){
    if (value == null) return null;
    const raw = String(value).trim();
    if (!raw || raw.toUpperCase() === '#N/A') return null;
    const num = parseFloat(raw);
    return Number.isFinite(num) ? num : null;
  }

  window.initGeoPlacesNow = function initGeoPlacesNow(options){
    const map = options && options.map;
    const rows = (options && options.rows) || [];
    const normalizeColor = options && options.normalizeColor;

    if (!map || !window.ol){
      return null;
    }

    const groupedFeatures = {};
    const orderedSubLayers = [];

    rows.forEach((row) => {
      const name = String(row.Name || '').trim();
      const lat = parseNowCoordinate(row.LatitudeNOW);
      const lon = parseNowCoordinate(row.LongitudeNOW);

      // Ignore rows where NOW coordinates are not available.
      if (!name || name.toUpperCase() === '#N/A' || lat == null || lon == null) return;

      const subLayerName = (String(row.SubLayer || '').trim()) || 'Uncategorised';

      const pinColor = typeof normalizeColor === 'function'
        ? normalizeColor(row.PincolorNOW, row.Pincolor || row.color)
        : (row.PincolorNOW || row.Pincolor || row.color || '#06202B');

      const feature = new ol.Feature({
        geometry: new ol.geom.Point(ol.proj.fromLonLat([lon, lat]))
      });

      feature.setProperties({
        Name: name,
        Latitude: row.Latitude,
        LongORG: row.LongORG,
        SubLayer: subLayerName,
        Information: row.categoryNOW,
        adjust: row.adjustNOW,
        Pincolor: pinColor,
        isGeoPlacesNowFeature: true
      });

      if (!groupedFeatures[subLayerName]){
        groupedFeatures[subLayerName] = [];
        orderedSubLayers.push(subLayerName);
      }

      groupedFeatures[subLayerName].push(feature);
    });

    const layer = new ol.layer.Group({
      visible: true,
      properties: {
        title: 'GeoPlaces NOW',
        isGeoPlacesNowLayer: true
      },
      layers: []
    });

    const subLayers = [];
    orderedSubLayers.forEach((subLayerName) => {
      const vectorLayer = new ol.layer.Vector({
        source: new ol.source.Vector({ features: groupedFeatures[subLayerName] }),
        style: options.style,
        visible: true,
        properties: {
          title: subLayerName,
          isPlaceLayer: true
        }
      });
      subLayers.push(vectorLayer);
      layer.getLayers().push(vectorLayer);
    });

    // Keep this layer behind RisalaCoordinates.
    layer.setZIndex(9);
    map.addLayer(layer);

    function setVisible(visible){
      const isVisible = Boolean(visible);
      layer.setVisible(isVisible);
    }

    function getVisible(){
      return layer.getVisible();
    }

    function getFirstColor(){
      if (!subLayers.length) return '#06202B';
      const features = subLayers[0].getSource().getFeatures();
      if (!features.length) return '#06202B';
      return features[0].get('Pincolor') || '#06202B';
    }

    function getSubLayers(){
      return subLayers.slice();
    }

    // Every NOW place, whatever sublayer it belongs to (used by the search).
    function getFeatures(){
      return orderedSubLayers.flatMap((name) => groupedFeatures[name]);
    }

    return {
      layer,
      getFeatures,
      setVisible,
      getVisible,
      getFirstColor,
      getSubLayers
    };
  };
})();