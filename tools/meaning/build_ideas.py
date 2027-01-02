"""Builds public/data/embed/ideas.bin: what every verse of the Bible says, as meaning vectors the console compares a
pastor's words with (js/meaningworker.js).

A verse gets one vector for each way of putting it: its KJV words, its plain meaning, each way preachers say it
(data/meanings.json), and all of them together. One vector for everything was a blur, near nothing he would say in a
breath. The vectors come from the console's own model, are cut to DIMS directions and rounded to 4 bits (js and this must
agree: see pack.py). About 40 minutes on a 2-core laptop; finished parts in the cache folder are not made again.

Some ideas are near anything a preacher says ("thou receivedst thy good things"): with a file of ordinary sermon talk (a
JSON list of stretches of 12 to 35 words, none of them a verse; ours is not in the repo) each idea's nearness to it is
taken off.

Needs python3 with numpy, and gcc.    Run:  python3 tools/meaning/build_ideas.py [cache folder] [talk.json]
The scanner:  rustc --edition 2024 --crate-type cdylib --target wasm32-unknown-unknown -C opt-level=3 -C panic=abort \\
              -C link-arg=--import-memory -C strip=symbols -o public/vendor/meaning/scan.wasm tools/meaning/scan.rs
"""
import glob, hashlib, json, os, subprocess, sys, unicodedata
import numpy as np
from pack import pack

DIMS = 192
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '..', '..', 'public')
MODEL = os.path.join(ROOT, 'vendor', 'models', 'bge-small-en-v1.5')
CACHE = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/.cache/pneuma-ideas')); os.makedirs(CACHE, exist_ok=True)

# ---- the texts
kjv = [t for b in json.load(open(f'{ROOT}/data/kjv.json')) for c in b['c'] for t in c]
meanings = json.load(open(f'{ROOT}/data/meanings.json'))['v']
assert len(kjv) == len(meanings)
pairs = []
for i, m in enumerate(meanings):
    plain, _, ways = m.partition(' | ')
    for t in {plain.strip(), kjv[i], ' '.join(f'{kjv[i]} | {m}'.split()), *(w.strip() for w in ways.split(';'))}:
        if len(t.split()) >= 2: pairs.append((t, i))
texts = sorted({t for t, _ in pairs}, key=lambda t: (len(t), t))

# ---- the model's weights, read out of its .onnx file
def varint(b, i):
    r = s = 0
    while True:
        c = b[i]; i += 1; r |= (c & 127) << s; s += 7
        if c < 128: return r, i
def fields(b):
    i = 0
    while i < len(b):
        t, i = varint(b, i); w = t & 7
        if w == 0: v, i = varint(b, i)
        elif w == 2: n, i = varint(b, i); v = b[i:i + n]; i += n
        else: n = 4 if w == 5 else 8; v = b[i:i + n]; i += n
        yield t >> 3, v
def weights():
    raw = b''.join(open(f, 'rb').read() for f in sorted(glob.glob(MODEL + '/onnx/*'))); init = {}
    for k, v in fields(next(v for k, v in fields(raw) if k == 7)):
        if k != 5: continue
        dims, name, data, kind, ints = [], '', None, 0, []
        for a, x in fields(v):
            if a in (1, 5):
                to = dims if a == 1 else ints
                if isinstance(x, int): to.append(x)
                else:
                    i = 0
                    while i < len(x): y, i = varint(x, i); to.append(y)
            elif a == 2: kind = x
            elif a == 8: name = x.decode()
            elif a == 9: data = x
            elif a == 4: ints = np.frombuffer(x, np.float32)
        T = {1: np.float32, 2: np.uint8, 3: np.int8, 6: np.int32, 7: np.int64}.get(kind, np.int64)
        init[name] = (np.frombuffer(data, T) if data is not None else np.array(ints, T)).reshape(dims)
    mats = sorted((n[:-10] for n in init if n.startswith('onnx::MatMul') and n.endswith('_quantized')), key=lambda n: int(n.split('_')[1]))
    assert len(mats) == 72
    emb = lambda n: (init[n + '.weight_quantized'].astype(np.float32) - np.float32(init[n + '.weight_zero_point'])) * np.float32(init[n + '.weight_scale'])
    out = [emb('embeddings.word_embeddings'), emb('embeddings.position_embeddings'), emb('embeddings.token_type_embeddings')[0], init['embeddings.LayerNorm.weight'], init['embeddings.LayerNorm.bias']]
    for l in range(12):
        p = f'encoder.layer.{l}.'
        for m, b in zip(mats[l * 6:l * 6 + 6], ['attention.self.query', 'attention.self.key', 'attention.self.value', 'attention.output.dense', 'intermediate.dense', 'output.dense']):
            w = init[m + '_quantized'].astype(np.float32) * init[m + '_scale']; n, o = w.shape
            out += [w.reshape(n, o // 16, 16).transpose(1, 0, 2), init[p + b + '.bias']]
        for b in ('attention.output.LayerNorm', 'output.LayerNorm'): out += [init[p + b + '.weight'], init[p + b + '.bias']]
    with open(f'{CACHE}/w.bin', 'wb') as f:
        for a in out: f.write(a.astype(np.float32).ravel().tobytes())

# ---- its word pieces
VOCAB = json.load(open(MODEL + '/tokenizer.json'))['model']['vocab']
punct = lambda c: 33 <= ord(c) <= 47 or 58 <= ord(c) <= 64 or 91 <= ord(c) <= 96 or 123 <= ord(c) <= 126 or unicodedata.category(c)[0] == 'P'
memo = {}
def word(w):
    if w not in memo:
        r, i = [], 0
        while i < len(w):
            j = len(w)
            while j > i and ('##' if i else '') + w[i:j] not in VOCAB: j -= 1
            if j == i: r = [VOCAB['[UNK]']]; break
            r.append(VOCAB[('##' if i else '') + w[i:j]]); i = j
        memo[w] = r
    return memo[w]
def tokens(t):
    t = ''.join(c for c in unicodedata.normalize('NFD', t.lower()) if unicodedata.category(c) != 'Mn')
    t = ''.join(f' {c} ' if punct(c) else c for c in t)
    return [101] + [x for w in t.split() for x in word(w)][:510] + [102]

# ---- embed, 3,000 at a time
def embed(part):
    name = f'{CACHE}/{hashlib.sha1("\n".join(part).encode()).hexdigest()[:16]}'
    if not os.path.exists(name + '.bin'):
        ids = [tokens(t) for t in part]
        with open(name + '.ids', 'wb') as f:
            np.array([len(ids)] + [len(a) for a in ids], np.int32).tofile(f); np.array([x for a in ids for x in a], np.int32).tofile(f)
        subprocess.run([f'{CACHE}/bert', name + '.ids', name + '.tmp'], cwd=CACHE, check=True)
        os.replace(name + '.tmp', name + '.bin'); os.remove(name + '.ids')
    return np.fromfile(name + '.bin', np.float32).reshape(-1, 384)

if __name__ == '__main__':
    weights()
    subprocess.run(['gcc', '-O3', '-march=native', '-ffast-math', '-fopenmp', f'{HERE}/bert.c', '-o', f'{CACHE}/bert', '-lm'], check=True)
    vecs = []
    for i in range(0, len(texts), 3000):
        vecs.append(embed(texts[i:i + 3000])); print(f'{min(i + 3000, len(texts))}/{len(texts)}', flush=True)
    talk = None
    if len(sys.argv) > 2: talk = embed(['Represent this sentence for searching relevant passages: ' + t for t in json.load(open(sys.argv[2]))])
    at = {t: i for i, t in enumerate(texts)}
    row = np.array([at[t] for t, _ in pairs]); own = np.array([i for _, i in pairs])
    pack(np.concatenate(vecs)[row], own, DIMS, len(kjv), f'{ROOT}/data/embed',
         {'model': 'Xenova/bge-small-en-v1.5', 'local': 'bge-small-en-v1.5', 'query': 'Represent this sentence for searching relevant passages: ', 'pooling': 'cls', 'parts': 2}, talk)
