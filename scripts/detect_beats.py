#!/usr/bin/env python3
"""Detección de beats/onsets sobre un track de audio, SOLO con ffmpeg + numpy.

Por que existe: cortar AL BEAT sube la retencion. A ojo, los cortes caen entre
golpes y se siente "flojo". Esto devuelve los segundos de los golpes para que el
guion/el builder de reels corte donde la musica pega.

Metodo: ffmpeg decodifica a PCM mono 22050 -> flujo espectral (spectral flux) por
frames -> umbral adaptativo (mediana movil) -> peak-picking con separacion minima
derivada del BPM maximo. Sin librerias pesadas (numpy ya viene con faster-whisper).

Uso: python detect_beats.py <audio> [--bpm-min 90] [--bpm-max 180] [--sensitivity 0.5]
Salida: JSON {"beats": [s,...], "count": N, "sr": 22050, "method": "spectral-flux"}
"""
import argparse
import json
import subprocess
import sys

SR = 22050
WIN = 1024
HOP = 512


def decode_pcm(path):
    """ffmpeg -> float mono en [-1,1]."""
    cmd = ["ffmpeg", "-v", "quiet", "-i", path, "-ac", "1", "-ar", str(SR),
           "-f", "s16le", "-"]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    import numpy as np
    if not raw:
        return np.zeros(0, dtype=np.float32)
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0


def onset_envelope(x):
    import numpy as np
    if x.size < WIN:
        return np.zeros(0), np.zeros(0)
    win = np.hanning(WIN).astype(np.float32)
    n_frames = 1 + (x.size - WIN) // HOP
    # matriz de frames enventanados -> rFFT -> magnitud
    idx = np.arange(WIN)[None, :] + HOP * np.arange(n_frames)[:, None]
    frames = x[idx] * win
    mag = np.abs(np.fft.rfft(frames, axis=1))
    # flujo espectral: suma de incrementos positivos entre frames consecutivos
    diff = np.diff(mag, axis=0)
    flux = np.maximum(diff, 0).sum(axis=1)
    flux = np.concatenate([[0.0], flux])
    # normalizar
    if flux.max() > 0:
        flux = flux / flux.max()
    times = (np.arange(n_frames) * HOP) / SR
    return flux, times


def pick_peaks(flux, times, sensitivity, min_gap_s):
    import numpy as np
    if flux.size == 0:
        return []
    # umbral adaptativo: mediana movil + margen; sensitivity sube/baja el margen
    w = 21
    pad = np.pad(flux, (w, w), mode="edge")
    local = np.array([np.median(pad[i:i + 2 * w + 1]) for i in range(flux.size)])
    margin = (1.0 - sensitivity) * 0.15 + 0.02
    thr = local + margin
    min_gap = int(round(min_gap_s * SR / HOP))
    beats = []
    last = -min_gap - 1
    for i in range(1, flux.size - 1):
        if flux[i] > thr[i] and flux[i] >= flux[i - 1] and flux[i] >= flux[i + 1]:
            if i - last >= min_gap:
                beats.append(round(float(times[i]), 3))
                last = i
    return beats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("--bpm-min", type=float, default=90)
    ap.add_argument("--bpm-max", type=float, default=180)
    ap.add_argument("--sensitivity", type=float, default=0.5)
    a = ap.parse_args()
    try:
        import numpy  # noqa: F401
    except ImportError:
        print(json.dumps({"error": "numpy no disponible; usa el python del venv .venv-dits"}))
        return 1
    try:
        x = decode_pcm(a.audio)
    except subprocess.CalledProcessError as e:
        print(json.dumps({"error": "ffmpeg fallo: " + (e.stderr.decode()[:200] if e.stderr else "")}))
        return 1
    flux, times = onset_envelope(x)
    # separacion minima entre golpes: no mas rapido que bpm_max
    min_gap_s = 60.0 / max(a.bpm_max, 1)
    beats = pick_peaks(flux, times, a.sensitivity, min_gap_s)
    dur = round(x.size / SR, 3)
    print(json.dumps({"beats": beats, "count": len(beats), "sr": SR,
                      "duration": dur, "method": "spectral-flux"}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
