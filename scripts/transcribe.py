#!/usr/bin/env python3
"""Transcribe voz -> cues de subtitulo con timestamps por palabra (faster-whisper).

Es el motor de ae_add_captions. La colocacion en AE (capas de texto, palabra
activa en acento) la hace AELib.add_captions; ESTO solo produce los cues:
agrupa las palabras en trozos de 1-3 y calcula el arranque de cada palabra para
el karaoke.

Corta un cue cuando: se llega a max-words, hay puntuacion fuerte (.?!,) o hay un
silencio > 0.6s entre palabras. Asi el subtitulo respira con el habla.

Uso: python transcribe.py <audio|video> [--max-words 3] [--model base] [--lang es]
Salida: JSON {"cues":[{"text","start","end","words":[{"s"}...]}], "language","duration"}
"""
import argparse
import json
import sys

BREAK_CHARS = ".?!,;:"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("--max-words", type=int, default=3)
    ap.add_argument("--model", default="base")
    ap.add_argument("--lang", default=None)
    ap.add_argument("--gap", type=float, default=0.6, help="silencio que fuerza corte de cue")
    a = ap.parse_args()

    try:
        from faster_whisper import WhisperModel
    except ImportError:
        print(json.dumps({"error": "faster-whisper no instalado; usa el python del venv .venv-dits"}))
        return 1

    model = WhisperModel(a.model, device="cpu", compute_type="int8")
    segments, info = model.transcribe(a.audio, word_timestamps=True, language=a.lang, vad_filter=True)

    # aplanar a lista de palabras con tiempos
    words = []
    for seg in segments:
        if not seg.words:
            continue
        for w in seg.words:
            tok = (w.word or "").strip()
            if tok:
                words.append({"w": tok, "s": float(w.start), "e": float(w.end)})

    # agrupar en cues de 1..max-words
    cues = []
    cur = []
    for i, w in enumerate(words):
        cur.append(w)
        hard_break = any(w["w"].endswith(c) for c in BREAK_CHARS)
        gap_break = (i + 1 < len(words)) and (words[i + 1]["s"] - w["e"] > a.gap)
        full = len(cur) >= a.max_words
        last = i == len(words) - 1
        if hard_break or gap_break or full or last:
            text = " ".join(x["w"] for x in cur).strip()
            start = cur[0]["s"]
            end = max(cur[-1]["e"], start + 0.25)  # duracion minima legible
            cues.append({
                "text": text,
                "start": round(start, 3),
                "end": round(end, 3),
                "words": [{"s": round(x["s"], 3)} for x in cur],
            })
            cur = []

    dur = round(words[-1]["e"], 3) if words else 0.0
    print(json.dumps({"cues": cues, "language": info.language, "duration": dur,
                      "n_words": len(words)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
