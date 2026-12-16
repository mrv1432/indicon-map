"""Fits GPS to model space from OpenStreetMap landmarks -> data/geo.json"""
import json, sys, numpy as np
# name: lat, lon (OpenStreetMap centres), model x, y
P = {
 'stadium': (12.95822, 80.05755, 28.1, -28.8), 'management': (12.96112, 80.05843, 27.0, 8.2),
 'sit fountain': (12.96080, 80.05343, -31.2, -9.4), 'track': (12.96318, 80.05632, -3.0, 31.1),
 'polytechnic': (12.96225, 80.05993, 43.3, 27.3), 'medical college': (12.95828, 80.05891, 42.7, -24.9),
 'temple': (12.95923, 80.05848, 33.5, -15.0), 'mechanical': (12.96177, 80.05665, 3.4, 13.0),
 'sigma': (12.95952, 80.05651, 9.9, -17.2), 'sit pond north': (12.96132, 80.05317, -36.0, -3.65),
 'sit pond south': (12.96026, 80.05328, -31.85, -17.45), 'sit mechanical': (12.96269, 80.05426, -26.7, 16.9),
}
LAT0, LON0, KY = 12.9605, 80.0568, 110620.0
KX = 111320 * np.cos(np.radians(LAT0))
A = np.array(list(P.values())); EN = np.c_[(A[:, 1] - LON0) * KX, (A[:, 0] - LAT0) * KY]; XY = A[:, 2:]
def fit(en, xy): return np.linalg.lstsq(np.c_[en, np.ones(len(en))], xy, rcond=None)[0]
def apply(en, ctrl_en, ctrl_xy, C, warp=True):
    p = np.r_[en, 1] @ C
    if not warp: return p
    w = 1 / (((ctrl_en - en) ** 2).sum(1) + 60.0 ** 2)
    return p + ((ctrl_xy - np.c_[ctrl_en, np.ones(len(ctrl_en))] @ C) * w[:, None]).sum(0) / w.sum()
C = fit(EN, XY); scale = 1 / np.sqrt(abs(np.linalg.det(C[:2])))
for warp in (False, True):
    e = []
    for i in range(len(A)):
        m = np.arange(len(A)) != i
        e.append(np.hypot(*(apply(EN[i], EN[m], XY[m], fit(EN[m], XY[m]), warp) - XY[i])) * scale)
    print('leave-one-out', 'warp' if warp else 'affine', 'median %.0f m, worst %.0f m (%s)' % (np.median(e), max(e), list(P)[int(np.argmax(e))]))
gate = np.linalg.solve(C[:2].T, np.array([43.0, -11.3]) - C[2]); print('main gate', LAT0 + gate[1] / KY, LON0 + gate[0] / KX)
json.dump(dict(lat0=LAT0, lon0=LON0, kx=round(KX, 1), ky=KY, affine=C.round(6).tolist(), metresPerUnit=round(float(scale), 2),
  gate=[round(LAT0 + gate[1] / KY, 5), round(LON0 + gate[0] / KX, 5)],
  control=[[*e.round(1).tolist(), *r.round(2).tolist()] for e, r in zip(EN, XY - np.c_[EN, np.ones(len(EN))] @ C)]),
  open(sys.argv[1], 'w'), indent=1)
print('metres per unit', scale)
