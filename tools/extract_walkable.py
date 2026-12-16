"""Pull walkable ground and obstacles out of the campus .blend for the navmesh bake.

blender -b Sairam_Landscaped.blend -P tools/extract_walkable.py -- tools/walkable.json
Model units are kept (about 8.6 m each); output is three.js space: x, up, -y.
"""
import json
import sys
import bpy
import numpy as np

# Short links the road mesh leaves open between a road and a door: x0, y0, x1, y1.
LINKS = [
    (15.45, 1.35, 23.6, 2.95),   # library forecourt to D Block, behind A Block
    (20.8, 2.8, 23.5, 4.0),      # D Block doorway recess
    (28.2, 7.8, 30.8, 8.7),      # Management portico to the avenue
    (37.6, 9.0, 39.7, 9.9),      # bus parking to the avenue
]
IGNORE = ('Roads', 'Fence', 'Cube', 'SEC_Ground', 'KHO_KHO', 'SIT_ground', 'SIT_Front_Ground')
HEAD = 0.30   # anything lower than this above the road blocks a person

dg = bpy.context.evaluated_depsgraph_get()


def triangles(ob):
    ev = ob.evaluated_get(dg)
    me = ev.to_mesh()
    me.calc_loop_triangles()
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    mw = np.array(ob.matrix_world)
    co = co.reshape(-1, 3) @ mw[:3, :3].T + mw[:3, 3]
    ix = np.empty(len(me.loop_triangles) * 3, int)
    me.loop_triangles.foreach_get('vertices', ix)
    ev.to_mesh_clear()
    return co[ix.reshape(-1, 3)]


def up_ratio(t):
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    return np.abs(n[:, 2]) / (np.linalg.norm(n, axis=1) + 1e-12)


road = triangles(bpy.data.objects['Roads.001'])
road = road[(up_ratio(road) > .9) & (road[:, :, 2].min(1) > 0)]
road[:, :, 2] = .055
for x0, y0, x1, y1 in LINKS:
    z = .055
    quad = [[[x0, y0, z], [x1, y0, z], [x1, y1, z]], [[x0, y0, z], [x1, y1, z], [x0, y1, z]]]
    road = np.concatenate([road, np.array(quad)])

walls = []
for ob in bpy.data.collections['01  Original campus  |  Editing'].objects:
    if ob.type != 'MESH' or ob.name.startswith(IGNORE):
        continue
    t = triangles(ob)
    # Only upright faces: roofs and floors would become walkable islands.
    keep = (up_ratio(t) < .5) & (t[:, :, 2].max(1) > .12) & (t[:, :, 2].min(1) < .055 + HEAD)
    walls.append(t[keep])
walls = np.concatenate(walls)


def three(t):
    return np.stack([t[:, :, 0], t[:, :, 2], -t[:, :, 1]], -1).reshape(-1).round(4).tolist()


json.dump({'road': three(road), 'walls': three(walls)}, open(sys.argv[-1], 'w'))
print('road', len(road), 'walls', len(walls))
