// Clip native Neshan administrative lines off the UI thread. The national
// outline is shared with the context mask; no separate province geometry is used.
let rows = new Map(), cells = new Map(), bounds, cache = new Map();
const epsilon = 1e-9;
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const subtract = (a, b) => [a[0] - b[0], a[1] - b[1]];
const same = (a, b) => Math.abs(a[0] - b[0]) < epsilon && Math.abs(a[1] - b[1]) < epsilon;

function initialize(rings) {
    rows.clear(); cells.clear(); cache.clear(); bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ring of rings) for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1], b = ring[i], edge = {a, b};
        const west = Math.min(a[0], b[0]), east = Math.max(a[0], b[0]);
        const south = Math.min(a[1], b[1]), north = Math.max(a[1], b[1]);
        bounds = [Math.min(bounds[0], west), Math.min(bounds[1], south), Math.max(bounds[2], east), Math.max(bounds[3], north)];
        for (let y = Math.floor(south); y <= Math.floor(north); y++) {
            if (!rows.has(y)) rows.set(y, []);
            rows.get(y).push(edge);
            for (let x = Math.floor(west); x <= Math.floor(east); x++) {
                const key = `${x}/${y}`;
                if (!cells.has(key)) cells.set(key, []);
                cells.get(key).push(edge);
            }
        }
    }
}

function inside(point) {
    const [x, y] = point;
    if (x < bounds[0] - epsilon || x > bounds[2] + epsilon || y < bounds[1] - epsilon || y > bounds[3] + epsilon) return false;
    let contained = false;
    for (const {a, b} of rows.get(Math.floor(y)) || []) {
        if (Math.abs(cross(subtract(point, a), subtract(b, a))) < epsilon &&
            x >= Math.min(a[0], b[0]) - epsilon && x <= Math.max(a[0], b[0]) + epsilon &&
            y >= Math.min(a[1], b[1]) - epsilon && y <= Math.max(a[1], b[1]) + epsilon) return true;
        if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) contained = !contained;
    }
    return contained;
}

function segment(a, b) {
    const west = Math.max(bounds[0], Math.min(a[0], b[0])), east = Math.min(bounds[2], Math.max(a[0], b[0]));
    const south = Math.max(bounds[1], Math.min(a[1], b[1])), north = Math.min(bounds[3], Math.max(a[1], b[1]));
    if (west > east || south > north || same(a, b)) return [];
    const edges = new Set(), cuts = [0, 1], direction = subtract(b, a);
    for (let y = Math.floor(south); y <= Math.floor(north); y++) for (let x = Math.floor(west); x <= Math.floor(east); x++) {
        for (const edge of cells.get(`${x}/${y}`) || []) edges.add(edge);
    }
    for (const edge of edges) {
        const side = subtract(edge.b, edge.a), offset = subtract(edge.a, a), denominator = cross(direction, side);
        if (Math.abs(denominator) > 1e-12) {
            const t = cross(offset, side) / denominator, u = cross(offset, direction) / denominator;
            if (t >= 0 && t <= 1 && u >= -epsilon && u <= 1 + epsilon) cuts.push(t);
        } else if (Math.abs(cross(offset, direction)) < epsilon) {
            const axis = Math.abs(direction[0]) > Math.abs(direction[1]) ? 0 : 1;
            for (const point of [edge.a, edge.b]) {
                const t = (point[axis] - a[axis]) / direction[axis];
                if (t > 0 && t < 1) cuts.push(t);
            }
        }
    }
    cuts.sort((x, y) => x - y);
    const at = t => [a[0] + direction[0] * t, a[1] + direction[1] * t], result = [];
    for (let i = 1; i < cuts.length; i++) {
        const start = cuts[i - 1], end = cuts[i];
        if (end - start > 1e-12 && inside(at((start + end) / 2))) result.push([at(start), at(end)]);
    }
    return result;
}

function clip(geometry) {
    const key = JSON.stringify(geometry);
    if (cache.has(key)) return cache.get(key);
    const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : [];
    const result = [];
    for (const line of lines) {
        let current = null;
        for (let i = 1; i < line.length; i++) {
            const parts = segment(line[i - 1], line[i]);
            if (!parts.length) { current = null; continue; }
            for (const part of parts) {
                if (current && same(current[current.length - 1], part[0])) current.push(part[1]);
                else { current = part; result.push(current); }
            }
        }
    }
    cache.set(key, result);
    if (cache.size > 1500) cache.delete(cache.keys().next().value);
    return result;
}

self.onmessage = ({data}) => {
    if (data.rings) { initialize(data.rings); return; }
    const coordinates = [], seen = new Set();
    for (const geometry of data.geometries) {
        const key = JSON.stringify(geometry);
        if (!seen.has(key)) { seen.add(key); coordinates.push(...clip(geometry)); }
    }
    self.postMessage({id: data.id, collection: {type: 'FeatureCollection', features: coordinates.length ? [
        {type: 'Feature', properties: {}, geometry: {type: 'MultiLineString', coordinates}}
    ] : []}});
};
