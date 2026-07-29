#!/usr/bin/env python3
"""Medicion real de texto y wrap por ancho, no por numero de caracteres.

POR QUE EXISTE: los builders cortaban las lineas contando caracteres
(`len(linea) <= 19`). Un caracter no mide lo mismo que otro — "IA" y "mm" son
dos caracteres y ocupan anchos muy distintos — asi que el corte por conteo
produce dos defectos visibles en el render:

  1. lineas que se pasan del margen (se ven pegadas al borde derecho)
  2. viudas: la ultima linea con una sola palabra corta

Aqui se mide el ancho REAL sumando los advance widths de la fuente, y se
reparte el texto para que ninguna linea se pase y la ultima no quede huerfana.

Si fontTools no esta disponible (p. ej. un entorno sin instalar), todo cae con
elegancia al comportamiento anterior: se estima por caracteres. Nunca revienta
un render por no poder medir.
"""
import os

AQUI = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(AQUI, ".."))
DIR_FUENTES = os.path.join(REPO, "assets", "fonts")

_cache_metricas = {}
_indice_fuentes = None


def _indice():
    """postScriptName -> ruta del ttf. Se construye una vez."""
    global _indice_fuentes
    if _indice_fuentes is not None:
        return _indice_fuentes
    _indice_fuentes = {}
    try:
        from fontTools.ttLib import TTFont
    except ImportError:
        return _indice_fuentes
    if not os.path.isdir(DIR_FUENTES):
        return _indice_fuentes
    for nombre in os.listdir(DIR_FUENTES):
        if not nombre.lower().endswith((".ttf", ".otf")):
            continue
        ruta = os.path.join(DIR_FUENTES, nombre)
        try:
            f = TTFont(ruta, lazy=True)
            for rec in f["name"].names:
                if rec.nameID == 6:  # PostScript name
                    try:
                        _indice_fuentes[rec.toUnicode()] = ruta
                    except UnicodeDecodeError:
                        pass
                    break
            f.close()
        except Exception:
            continue
    return _indice_fuentes


def _metricas(ps_name):
    """(advance por caracter, unitsPerEm) o None si no se puede medir."""
    if ps_name in _cache_metricas:
        return _cache_metricas[ps_name]
    ruta = _indice().get(ps_name)
    if not ruta:
        _cache_metricas[ps_name] = None
        return None
    try:
        from fontTools.ttLib import TTFont
        f = TTFont(ruta, lazy=True)
        upem = f["head"].unitsPerEm
        cmap = f.getBestCmap()
        hmtx = f["hmtx"]
        anchos = {}
        for cp, glifo in cmap.items():
            try:
                anchos[chr(cp)] = hmtx[glifo][0]
            except KeyError:
                continue
        f.close()
        _cache_metricas[ps_name] = (anchos, upem)
    except Exception:
        _cache_metricas[ps_name] = None
    return _cache_metricas[ps_name]


def ancho(texto, ps_name, size, tracking=0):
    """Ancho del texto en px. tracking va en milesimas de em, como en AE."""
    m = _metricas(ps_name)
    if not m:
        # sin metricas: aproximacion generica (0.52 em por caracter)
        return len(texto) * size * 0.52
    anchos, upem = m
    por_defecto = upem * 0.5
    total = sum(anchos.get(c, por_defecto) for c in texto)
    px = total / upem * size
    if tracking:
        px += (tracking / 1000.0) * size * max(len(texto) - 1, 0)
    return px


def envolver(texto, ps_name, size, ancho_max, tracking=0, evitar_viudas=True):
    """Reparte el texto en lineas que caben de verdad en ancho_max.

    Devuelve el texto con saltos de linea REALES ("\\n" imprimiria los dos
    caracteres literales dentro de AE — es un bug ya documentado del proyecto).
    """
    palabras = texto.split()
    if not palabras:
        return texto

    lineas, actual = [], ""
    for p in palabras:
        cand = f"{actual} {p}".strip()
        if not actual or ancho(cand, ps_name, size, tracking) <= ancho_max:
            actual = cand
        else:
            lineas.append(actual)
            actual = p
    if actual:
        lineas.append(actual)

    # Viuda: la ultima linea con una sola palabra corta se ve como un descuido.
    # Se baja una palabra de la penultima si el resultado sigue cabiendo.
    if evitar_viudas and len(lineas) >= 2:
        ultima = lineas[-1].split()
        if len(ultima) == 1 and len(ultima[0]) <= 4:
            previa = lineas[-2].split()
            if len(previa) >= 2:
                movida = previa[-1]
                nueva_previa = " ".join(previa[:-1])
                nueva_ultima = f"{movida} {lineas[-1]}"
                if ancho(nueva_ultima, ps_name, size, tracking) <= ancho_max:
                    lineas[-2] = nueva_previa
                    lineas[-1] = nueva_ultima

    return "\n".join(lineas)


def cabe(texto, ps_name, size, ancho_max, tracking=0):
    """True si CADA linea entra en ancho_max. Para verificar tras componer."""
    return all(ancho(l, ps_name, size, tracking) <= ancho_max
               for l in texto.split("\n"))
