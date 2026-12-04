"""Split each per-speaker TTS clip into one segment per line by cutting at the N-1 longest pauses."""
import json, subprocess, sys, wave
import numpy as np, imageio_ffmpeg
from pathlib import Path
V = Path(__file__).resolve().parents[1] / 'assets/voice'
FF = imageio_ffmpeg.get_ffmpeg_exe()
SR = 48000
def load(p):
    raw = subprocess.run([FF, '-v', 'error', '-i', str(p), '-f', 's16le', '-ac', '1', '-ar', str(SR), '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.int16).astype(np.float32) / 32768
def save(p, x):
    with wave.open(str(p), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype(np.int16).tobytes())
clips = json.loads((V / 'clips.json').read_text())
texts = json.loads((V / 'texts.json').read_text())
out = {}
(V / 'lines').mkdir(exist_ok=True)
for name, ids in clips.items():
    x = load(V / f'{name}.wav')
    win = SR // 100  # 10ms
    n = len(x) // win
    rms = np.sqrt((x[:n * win].reshape(n, win) ** 2).mean(1))
    thr = max(rms.max() * 0.02, 0.003)
    quiet = rms < thr
    gaps = []  # (length, start, end) in windows
    i = 0
    while i < n:
        if quiet[i]:
            j = i
            while j < n and quiet[j]: j += 1
            if i > 0 and j < n: gaps.append((j - i, i, j))
            i = j
        else: i += 1
    # Alignment by dynamic programming: pick N-1 pauses that (a) are long and (b) make each
    # segment's duration proportional to its text length.
    cand = [g for g in gaps if g[0] >= 20]
    cand.sort(key=lambda g: g[1])
    lens = np.array([len(texts[b]) for b in ids], float)
    rate = n / lens.sum()  # windows per char
    pos = [0] + [(g[1] + g[2]) / 2 for g in cand] + [n]
    glen = [0] + [g[0] for g in cand] + [0]
    M, K = len(pos), len(ids)
    INF = 1e18
    best = np.full((K + 1, M), INF); prev = np.zeros((K + 1, M), int)
    best[0][0] = 0
    for k in range(1, K + 1):
        for j in range(1, M):
            if k == K and j != M - 1: continue
            if k < K and j == M - 1: continue
            for i in range(j):
                if best[k - 1][i] >= INF: continue
                dur = pos[j] - pos[i]; exp = lens[k - 1] * rate
                cost = best[k - 1][i] + 6 * np.log(dur / exp) ** 2 - (glen[j] / 100 if k < K else 0)
                if cost < best[k][j]: best[k][j] = cost; prev[k][j] = i
    path = []; j = M - 1
    for k in range(K, 0, -1): path.append(j); j = prev[k][j]
    path = path[::-1][:-1]
    cuts = [cand[j - 1] for j in path]
    print(name, 'cut gaps (s):', [round(g[0] / 100, 2) for g in cuts])
    # segments: speech bounds
    bounds = [0] + [ (g[1] + g[2]) // 2 for g in cuts] + [n]
    for k, bid in enumerate(ids):
        a, b = bounds[k], bounds[k + 1]
        seg = np.where(~quiet[a:b])[0]
        s0 = max(a, a + seg[0] - 4); s1 = min(b, a + seg[-1] + 8)
        y = x[s0 * win:s1 * win].copy()
        f = min(len(y), int(SR * 0.012)); y[:f] *= np.linspace(0, 1, f); y[-f:] *= np.linspace(1, 0, f)
        save(V / 'lines' / f'{bid}.wav', y)
        out[bid] = round(len(y) / SR, 3)
(V / 'lines.json').write_text(json.dumps(out, indent=1))
print('total speech', round(sum(out.values()), 1), 's;', len(out), 'lines')
