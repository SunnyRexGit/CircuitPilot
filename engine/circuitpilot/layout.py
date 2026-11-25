"""Deterministic proposals in mm; never described as a completed PCB route."""
from collections import deque
import math
from .electrical import number


def schematic_layout(components, module_order, module_spacing=400, row_spacing=150):
    """EDA raw coordinate proposals, grouped by module; symbol geometry is not known here."""
    number('module_spacing', module_spacing)
    number('row_spacing', row_spacing)
    result = []
    for column, module in enumerate(module_order):
        for row, component in enumerate(sorted((c for c in components if c['module'] == module), key=lambda c: c['ref'])):
            result.append({'ref': component['ref'], 'x': column * module_spacing, 'y': -row * row_spacing, 'rotation': 0})
    if len(result) != len(components):
        raise ValueError('Every component must belong to exactly one module')
    return {'units': 'EDA raw coordinate', 'placements': result, 'geometryVerified': False}


def pcb_shelf_layout(components, width_mm, height_mm, clearance_mm):
    """Axis-aligned bounding boxes, rectangular board only, no rotations or RF constraints."""
    for key, value in [('width', width_mm), ('height', height_mm), ('clearance', clearance_mm)]:
        number(key, value)
    x = y = clearance_mm
    row_height = 0
    result = []
    seen = set()
    for component in sorted(components, key=lambda c: c['ref']):
        if component['ref'] in seen:
            raise ValueError('Duplicate component reference')
        seen.add(component['ref'])
        w = number('component width', component['widthMm'])
        h = number('component height', component['heightMm'])
        if w + 2 * clearance_mm > width_mm or h + 2 * clearance_mm > height_mm:
            raise ValueError('Component exceeds board bounds')
        if x + w + clearance_mm > width_mm:
            x = clearance_mm
            y += row_height + clearance_mm
            row_height = 0
        if y + h + clearance_mm > height_mm:
            raise ValueError('No feasible shelf placement inside board')
        result.append({'ref': component['ref'], 'centerMm': [x + w / 2, y + h / 2], 'bboxMm': [x, y, x + w, y + h]})
        x += w + clearance_mm
        row_height = max(row_height, h)
    return {'status': 'proposal', 'units': 'mm', 'placements': result, 'drcVerified': False}


def route_grid(start, end, width_cells, height_cells, obstacles, grid_mm, track_width_mm, clearance_mm):
    """Bounded orthogonal BFS, single layer/pair. Obstacles are mm axis-aligned rectangles.

    Inflation includes track half-width. Grid edges remain inside the clearance boundary.
    Cannot infer copper, pad exits, vias, differential pairs or same-net exceptions.
    Caller must include all foreign copper and keepouts. No complete-board claim.
    """
    for dim in (width_cells, height_cells):
        if isinstance(dim, bool) or not isinstance(dim, int) or dim < 2:
            raise ValueError('Grid dimensions must be integers >= 2')
    if width_cells * height_cells > 250000:
        raise ValueError('Grid exceeds bounded search limit')
    for key, value in [('grid_mm', grid_mm), ('track_width_mm', track_width_mm), ('clearance_mm', clearance_mm)]:
        number(key, value)
    if len(obstacles) > 10000:
        raise ValueError('Too many obstacles')
    for p in [start, end]:
        if len(p) != 2 or any(isinstance(v, bool) or not isinstance(v, int) for v in p):
            raise ValueError('Endpoints must be integer grid coordinates')
    margin = track_width_mm / 2 + clearance_mm
    rects = []
    for rect in obstacles:
        if len(rect) != 4 or not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in rect):
            raise ValueError('Obstacle must be finite [minX,minY,maxX,maxY] in mm')
        if rect[0] > rect[2] or rect[1] > rect[3]:
            raise ValueError('Inverted obstacle bounds')
        rects.append(rect)
    def free(point):
        x, y = (v * grid_mm for v in point)
        if not (margin <= x <= (width_cells - 1) * grid_mm - margin and margin <= y <= (height_cells - 1) * grid_mm - margin):
            return False
        return not any(l - margin <= x <= r + margin and b - margin <= y <= t + margin for l, b, r, t in rects)
    start, end = tuple(start), tuple(end)
    if not free(start) or not free(end):
        raise ValueError('Endpoint blocked or outside allowed board region')
    queue = deque([start])
    parent = {start: None}
    while queue:
        point = queue.popleft()
        if point == end:
            path = []
            while point is not None:
                path.append([point[0] * grid_mm, point[1] * grid_mm])
                point = parent[point]
            return {'status': 'proposal', 'units': 'mm', 'points': path[::-1], 'drcVerified': False}
        for dx, dy in [(1, 0), (0, 1), (-1, 0), (0, -1)]:
            next_point = (point[0] + dx, point[1] + dy)
            if next_point not in parent and free(next_point):
                parent[next_point] = point
                queue.append(next_point)
    return {'status': 'unroutable', 'points': [], 'drcVerified': False}
