import L from 'leaflet';

// Leaflet finishes a zoom animation on a timer. If the map is closed mid-zoom
// (leaving the page while it animates), that timer runs on a removed map and
// throws "_leaflet_pos" errors. Skip the finishing step when the map is gone.
const proto = L.Map.prototype;
if (!proto.salbarkainGuarded) {
  const finishZoom = proto._onZoomTransitionEnd;
  proto._onZoomTransitionEnd = function guardedZoomEnd(...args) {
    if (!this._mapPane || !this._container) return undefined;
    return finishZoom.apply(this, args);
  };
  proto.salbarkainGuarded = true;
}
