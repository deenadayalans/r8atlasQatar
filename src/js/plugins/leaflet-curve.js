/*
 * Leaflet.curve v0.9.2 - a plugin for drawing Bézier curves and other complex shapes.
 * (c) 2023 elfalem, MIT License
 * https://github.com/elfalem/Leaflet.curve
 */

(function() {
    'use strict';

    // Check for Leaflet
    if (typeof L === 'undefined') {
        throw new Error('Leaflet.curve requires Leaflet to be loaded first');
    }

    L.Curve = L.Path.extend({
        options: {
            animate: undefined
        },

        initialize: function(path, options) {
            L.setOptions(this, options);
            this._setPath(path);
        },

        _setPath: function(path) {
            this._path = path;
            this._coords = this._convertPath(path);
        },

        _convertPath: function(path) {
            var coords = [];
            var i = 0;
            while (i < path.length) {
                var cmd = path[i];
                switch (cmd) {
                    case 'M':
                        coords.push({ type: 'M', points: [this._latLngToPoint(path[i + 1])] });
                        i += 2;
                        break;
                    case 'L':
                        coords.push({ type: 'L', points: [this._latLngToPoint(path[i + 1])] });
                        i += 2;
                        break;
                    case 'C':
                        coords.push({ 
                            type: 'C', 
                            points: [
                                this._latLngToPoint(path[i + 1]),
                                this._latLngToPoint(path[i + 2]),
                                this._latLngToPoint(path[i + 3])
                            ]
                        });
                        i += 4;
                        break;
                    case 'Q':
                        coords.push({ 
                            type: 'Q', 
                            points: [
                                this._latLngToPoint(path[i + 1]),
                                this._latLngToPoint(path[i + 2])
                            ]
                        });
                        i += 3;
                        break;
                    case 'Z':
                        coords.push({ type: 'Z', points: [] });
                        i += 1;
                        break;
                    default:
                        i += 1;
                }
            }
            return coords;
        },

        _latLngToPoint: function(latlng) {
            if (Array.isArray(latlng)) {
                return L.latLng(latlng[0], latlng[1]);
            }
            return L.latLng(latlng);
        },

        setPath: function(path) {
            this._setPath(path);
            return this.redraw();
        },

        getPath: function() {
            return this._path;
        },

        setLatLngs: function(path) {
            return this.setPath(path);
        },

        getLatLngs: function() {
            return this.getPath();
        },

        // Trace method - returns points along the curve
        trace: function(samplingDistances) {
            var points = [];
            var currentPos = null;

            for (var i = 0; i < this._coords.length; i++) {
                var segment = this._coords[i];
                
                for (var j = 0; j < samplingDistances.length; j++) {
                    var t = samplingDistances[j];
                    var point = this._getPointOnSegment(segment, t, currentPos);
                    if (point) {
                        points.push(point);
                        currentPos = point;
                    }
                }
                
                // Update current position to end of segment
                if (segment.points.length > 0) {
                    currentPos = segment.points[segment.points.length - 1];
                }
            }

            return points;
        },

        _getPointOnSegment: function(segment, t, currentPos) {
            switch (segment.type) {
                case 'M':
                    return segment.points[0];
                case 'L':
                    if (currentPos) {
                        return this._lerp(currentPos, segment.points[0], t);
                    }
                    return segment.points[0];
                case 'C':
                    if (currentPos) {
                        return this._bezierCubic(currentPos, segment.points[0], segment.points[1], segment.points[2], t);
                    }
                    return segment.points[2];
                case 'Q':
                    if (currentPos) {
                        return this._bezierQuadratic(currentPos, segment.points[0], segment.points[1], t);
                    }
                    return segment.points[1];
                default:
                    return null;
            }
        },

        _lerp: function(p0, p1, t) {
            return L.latLng(
                p0.lat + (p1.lat - p0.lat) * t,
                p0.lng + (p1.lng - p0.lng) * t
            );
        },

        _bezierQuadratic: function(p0, p1, p2, t) {
            var x = (1 - t) * (1 - t) * p0.lat + 2 * (1 - t) * t * p1.lat + t * t * p2.lat;
            var y = (1 - t) * (1 - t) * p0.lng + 2 * (1 - t) * t * p1.lng + t * t * p2.lng;
            return L.latLng(x, y);
        },

        _bezierCubic: function(p0, p1, p2, p3, t) {
            var x = Math.pow(1 - t, 3) * p0.lat + 
                   3 * Math.pow(1 - t, 2) * t * p1.lat + 
                   3 * (1 - t) * t * t * p2.lat + 
                   t * t * t * p3.lat;
            var y = Math.pow(1 - t, 3) * p0.lng + 
                   3 * Math.pow(1 - t, 2) * t * p1.lng + 
                   3 * (1 - t) * t * t * p2.lng + 
                   t * t * t * p3.lng;
            return L.latLng(x, y);
        },

        _project: function() {
            this._rings = [];
            this._projectCoords();
        },

        _projectCoords: function() {
            // Project coordinates for rendering
            // Implementation for SVG path generation would go here
        },

        _update: function() {
            if (!this._map) { return; }
            this._updatePath();
        },

        _updatePath: function() {
            if (!this._renderer) { return; }
            
            var str = '';
            var currentPos = null;

            for (var i = 0; i < this._coords.length; i++) {
                var segment = this._coords[i];
                
                switch (segment.type) {
                    case 'M':
                        var point = this._map.latLngToLayerPoint(segment.points[0]);
                        str += 'M' + point.x + ',' + point.y;
                        currentPos = segment.points[0];
                        break;
                    case 'L':
                        var point = this._map.latLngToLayerPoint(segment.points[0]);
                        str += 'L' + point.x + ',' + point.y;
                        currentPos = segment.points[0];
                        break;
                    case 'C':
                        var cp1 = this._map.latLngToLayerPoint(segment.points[0]);
                        var cp2 = this._map.latLngToLayerPoint(segment.points[1]);
                        var end = this._map.latLngToLayerPoint(segment.points[2]);
                        str += 'C' + cp1.x + ',' + cp1.y + ' ' + cp2.x + ',' + cp2.y + ' ' + end.x + ',' + end.y;
                        currentPos = segment.points[2];
                        break;
                    case 'Q':
                        var cp = this._map.latLngToLayerPoint(segment.points[0]);
                        var end = this._map.latLngToLayerPoint(segment.points[1]);
                        str += 'Q' + cp.x + ',' + cp.y + ' ' + end.x + ',' + end.y;
                        currentPos = segment.points[1];
                        break;
                    case 'Z':
                        str += 'Z';
                        break;
                }
            }

            this._renderer._setPath(this, str);
        },

        _empty: function() {
            return !this._coords || !this._coords.length;
        },

        getCenter: function() {
            if (!this._coords || !this._coords.length) return null;
            
            // Return center of first point for simplicity
            return this._coords[0].points[0];
        },

        getBounds: function() {
            var bounds = new L.LatLngBounds();
            
            if (this._coords) {
                for (var i = 0; i < this._coords.length; i++) {
                    var segment = this._coords[i];
                    for (var j = 0; j < segment.points.length; j++) {
                        bounds.extend(segment.points[j]);
                    }
                }
            }
            
            return bounds;
        }
    });

    L.curve = function(path, options) {
        return new L.Curve(path, options);
    };

    // Helper function to convert raw points to smooth curve
    L.Curve.generateSmoothCurve = function(rawPoints, options) {
        if (!rawPoints || rawPoints.length < 2) {
            return rawPoints;
        }

        options = options || {};
        var smoothness = options.smoothness || 0.3; // Control point distance factor

        if (rawPoints.length === 2) {
            // Simple line for 2 points
            return ['M', rawPoints[0], 'L', rawPoints[1]];
        }

        var path = ['M', rawPoints[0]];
        
        if (rawPoints.length === 3) {
            // Quadratic curve for 3 points
            var midPoint = [
                (rawPoints[0][0] + rawPoints[2][0]) / 2,
                (rawPoints[0][1] + rawPoints[2][1]) / 2
            ];
            path.push('Q', rawPoints[1], rawPoints[2]);
            return path;
        }

        // Generate smooth cubic bezier curves for multiple points
        for (var i = 1; i < rawPoints.length; i++) {
            var p0 = rawPoints[i - 1];
            var p1 = rawPoints[i];
            var p2 = rawPoints[Math.min(i + 1, rawPoints.length - 1)];
            
            // Calculate control points for smooth curve
            var cp1 = [
                p0[0] + smoothness * (p1[0] - p0[0]),
                p0[1] + smoothness * (p1[1] - p0[1])
            ];
            var cp2 = [
                p1[0] - smoothness * (p2[0] - p0[0]),
                p1[1] - smoothness * (p2[1] - p0[1])
            ];
            
            if (i === 1) {
                // First curve segment
                path.push('C', cp1, cp2, p1);
            } else {
                // Subsequent segments
                path.push('S', cp2, p1);
            }
        }
        
        return path;
    };

})();