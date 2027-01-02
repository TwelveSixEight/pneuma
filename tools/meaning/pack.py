"""Packs idea vectors into what the console loads: a D-dimension basis (PCA) and, per idea, a scale, how near it is to any
ordinary talk, its verse and D 4-bit numbers."""
import numpy as np, json, time

DISCOUNT = 0.5  # of an idea's nearness to ordinary talk, taken off (chosen on services left out of the talk)

def pack(vecs, own, dims, count, out, meta, talk=None):
    vecs = vecs.astype(np.float32)
    C = np.zeros((vecs.shape[1],) * 2)
    every = max(1, len(vecs) // 40000)  # a sample is plenty for the directions
    S = vecs[::every]
    for i in range(0, len(S), 4000): C += (S[i:i + 4000].T @ S[i:i + 4000]).astype(np.float64)
    basis = np.linalg.eigh(C)[1][:, ::-1][:, :dims]
    # turned at random within those directions: the first ones carry far more than the last, which 4 bits would round away
    basis = (basis @ np.linalg.qr(np.random.default_rng(1).normal(size=(dims, dims)))[0]).astype(np.float32)
    small = np.concatenate([vecs[i:i + 20000] @ basis for i in range(0, len(vecs), 20000)])
    small /= np.linalg.norm(small, axis=1, keepdims=True)
    step = 2.6 * small.std(1) / 7  # the few numbers past 2.6 deviations are held at the edge, so the rest keep finer steps
    q = np.clip(np.round(small / step[:, None]), -7, 7).astype(np.int8)
    scale = (1 / np.linalg.norm(q.astype(np.float32), axis=1)).astype(np.float32)  # unit length again after rounding
    near = np.zeros(len(q), np.float32)
    if talk is not None:  # the mean of its 10 nearest stretches of talk, against the average idea's
        t = talk @ basis; t /= np.linalg.norm(t, axis=1, keepdims=True)
        for i in range(0, len(q), 4000): near[i:i + 4000] = np.partition((q[i:i + 4000] * scale[i:i + 4000, None]) @ t.T, -10, axis=1)[:, -10:].mean(1)
        near = DISCOUNT * (near - near.mean())
    p = (q + 8).astype(np.uint8)
    with open(out + '/ideas.bin', 'wb') as f:
        f.write(basis.tobytes()); f.write(scale.tobytes()); f.write(near.astype(np.float32).tobytes()); f.write(own.astype(np.uint16).tobytes()); f.write((p[:, 0::2] | (p[:, 1::2] << 4)).tobytes())
    json.dump({**meta, 'full': vecs.shape[1], 'dims': dims, 'ideas': len(vecs), 'count': count, 'stamp': time.strftime('%Y%m%d%H%M')}, open(out + '/ideas.json', 'w'))
    return basis, q, scale
