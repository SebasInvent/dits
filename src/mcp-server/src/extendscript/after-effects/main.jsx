// Dits MCP Bridge - After Effects ExtendScript Library (ES3)
// This file is copied to cep-panels/after-effects/jsx/main.jsx

// ---------------------------------------------------------------------------
// Polyfill de JSON — IMPRESCINDIBLE, no es un extra.
//
// ExtendScript es ES3 y NO trae JSON. El panel envuelve CADA llamada en
// JSON.stringify(...), asi que sin esto evalScript devuelve cadena vacia y
// TODOS los tools fallan con "JSON invalido desde AE:" (sin nada detras).
//
// En el Mac de Sebastian funcionaba porque algo mas del entorno definia JSON
// en el scope global de ExtendScript. En el MSI limpio no habia nada, y ahi
// salio el fallo (2026-07-29). Definirlo aqui quita esa dependencia implicita
// del entorno: este archivo se evalua en scope global al cargar la libreria,
// asi que JSON queda disponible para el wrapper del panel.
//
// No pisa un JSON existente.
// ---------------------------------------------------------------------------
if (typeof JSON === "undefined") {
  JSON = {};
}
// No mira versiones: PRUEBA el stringify que haya en memoria y lo reemplaza
// solo si esta roto. Asi un JSON nativo correcto nunca se pisa, y una version
// defectuosa de este mismo polyfill se corrige en caliente con reload_aelib.py
// (marcar version no servia: la v1 no dejaba marca y era indetectable).
var _ditsJsonRoto = true;
try {
  _ditsJsonRoto = (typeof JSON.stringify !== "function") ||
                  (JSON.stringify("a-b") !== '"a-b"') ||
                  (JSON.stringify({ "k": "v" }) !== '{"k":"v"}');
} catch (e) {
  _ditsJsonRoto = true;
}
if (_ditsJsonRoto) {
  JSON.__ditsPolyfill = 2;
  JSON.stringify = (function () {

    // TRAMPA DE EXTENDSCRIPT, medida en vivo el 2026-07-29:
    //
    //   var E = {"\n": "x"};  E["-"]  -->  NO da undefined, da algo truthy.
    //
    // Un lookup dinamico obj[caracter] resuelve contra cosas que no son claves
    // propias, asi que la version anterior de quote() hacia `if (ESCAPES[c])` y
    // con un simple guion concatenaba un objeto en vez del caracter: la cadena
    // salia corrupta y evalScript devolvia vacio. Sintoma: TODO lo que
    // devolviera un texto con "-" fallaba (nombres PostScript como
    // "SpaceGrotesk-Bold", por ejemplo) mientras lo demas funcionaba.
    //
    // Por eso aqui va comparacion explicita, sin ningun lookup dinamico.
    function quote(s) {
      var out = '"';
      for (var i = 0; i < s.length; i++) {
        var c = s.charAt(i);
        if (c === '"') out += '\\"';
        else if (c === "\\") out += "\\\\";
        else if (c === "\b") out += "\\b";
        else if (c === "\f") out += "\\f";
        else if (c === "\n") out += "\\n";
        else if (c === "\r") out += "\\r";
        else if (c === "\t") out += "\\t";
        else if (c < " ") {
          // caracteres de control: \u00XX con relleno a 4 digitos
          var hex = s.charCodeAt(i).toString(16);
          out += "\\u" + "0000".substring(hex.length) + hex;
        } else {
          out += c;
        }
      }
      return out + '"';
    }

    function str(value) {
      if (value === null) return "null";

      var t = typeof value;
      if (t === "string") return quote(value);
      if (t === "boolean") return value ? "true" : "false";
      if (t === "number") return isFinite(value) ? String(value) : "null";
      // undefined y function no son serializables
      if (t === "undefined" || t === "function") return undefined;

      if (value instanceof Array) {
        var items = [];
        for (var i = 0; i < value.length; i++) {
          var v = str(value[i]);
          // en un array, lo no serializable va como null para no correr indices
          items.push(v === undefined ? "null" : v);
        }
        return "[" + items.join(",") + "]";
      }

      var pairs = [];
      for (var k in value) {
        if (Object.prototype.hasOwnProperty.call(value, k)) {
          var pv = str(value[k]);
          // en un objeto, la clave no serializable se omite
          if (pv !== undefined) pairs.push(quote(k) + ":" + pv);
        }
      }
      return "{" + pairs.join(",") + "}";
    }

    return function (value) {
      var r = str(value);
      return r === undefined ? "null" : r;
    };
  })();
}
if (typeof JSON.parse !== "function") {
  JSON.parse = function (text) {
    // Validacion al estilo json2 antes de evaluar: descarta todo lo que no sea
    // JSON bien formado, para no evaluar codigo arbitrario.
    var t = String(text);
    var limpio = t
      .replace(/\\["\\\/bfnrtu]/g, "@")
      .replace(/"[^"\\\n\r]*"|true|false|null|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?/g, "]")
      .replace(/(?:^|:|,)(?:\s*\[)+/g, "");
    if (!/^[\],:{}\s]*$/.test(limpio)) {
      throw new Error("JSON.parse: texto mal formado");
    }
    return eval("(" + t + ")");
  };
}

var AELib = (function() {
  "use strict";

  function getActiveProject() { return app.project; }

  function findComp(name) {
    var proj = getActiveProject();
    for (var i = 1; i <= proj.numItems; i++) {
      var item = proj.item(i);
      if (item instanceof CompItem && item.name === name) return item;
    }
    return null;
  }

  function findLayer(comp, nameOrIndex) {
    if (typeof nameOrIndex === "number") return comp.layer(nameOrIndex);
    for (var i = 1; i <= comp.numLayers; i++) {
      if (comp.layer(i).name === nameOrIndex) return comp.layer(i);
    }
    return null;
  }

  function getProperty(layer, propPath) {
    // Resolve dotted paths (e.g. "Transform.Position", "Effects.Glow.Radius").
    if (propPath.indexOf(".") !== -1) {
      var parts = propPath.split(".");
      var p = layer;
      for (var i = 0; i < parts.length; i++) {
        p = p.property(parts[i]);
        if (!p) return null;
      }
      return p;
    }
    // Single name: try the layer shortcut, then fall back to the Transform group
    // (so "Opacity" / "Position" / "Scale" resolve on any AV/text layer).
    var direct = null;
    try { direct = layer.property(propPath); } catch (e) {}
    if (direct) return direct;
    try {
      var xf = layer.property("Transform");
      if (xf) { var sub = xf.property(propPath); if (sub) return sub; }
    } catch (e2) {}
    return direct;
  }

  function pngComplete(file) {
    // A finished PNG starts with the 8-byte signature and ends with IEND.
    // Cheapest reliable way to know AE finished writing.
    var f = new File(file.fsName);
    var ok = false;
    try {
      f.encoding = "BINARY";
      if (!f.open("r")) return false;
      var head = f.read(8);
      if (head.charCodeAt(0) === 0x89 && head.substr(1, 3) === "PNG") {
        f.seek(Math.max(0, f.length - 8), 0);
        ok = f.read(8).indexOf("IEND") !== -1;
      }
    } catch (e) {
      ok = false;
    } finally {
      try { f.close(); } catch (e2) {}
    }
    return ok;
  }

  function normColor(c) {
    // AE expects 0..1 floats. Callers (and the MCP schema's own default of
    // [255,255,255]) often send 0..255, which AE silently clamps to white.
    if (!c || c.length < 3) return c;
    var max = Math.max(c[0], c[1], c[2]);
    if (max > 1.0) return [c[0] / 255, c[1] / 255, c[2] / 255];
    return [c[0], c[1], c[2]];
  }

  function applyTextStyle(layer, params) {
    // add_text_layer never exposed tracking/leading/stroke, so every caller had
    // to drop into run_extendscript for basic typography. Now it's first-class.
    var tp = layer.property("Source Text");
    var td = tp.value;
    if (params.fontSize) td.fontSize = params.fontSize;
    if (params.fontFamily) td.font = params.fontFamily;
    if (params.fillColor) { td.applyFill = true; td.fillColor = normColor(params.fillColor); }
    if (params.tracking !== undefined && params.tracking !== null) td.tracking = params.tracking;
    if (params.leading !== undefined && params.leading !== null) td.leading = params.leading;
    else if (params.leadingRatio && params.fontSize) td.leading = params.fontSize * params.leadingRatio;
    if (params.strokeWidth) {
      td.applyStroke = true;
      td.strokeColor = params.strokeColor ? normColor(params.strokeColor) : [0, 0, 0];
      td.strokeWidth = params.strokeWidth;
      td.strokeOverFill = params.strokeOverFill === true;
    }
    // Defaults must live HERE too, not only in the MCP zod schema: the file
    // bridge can be driven directly (scripts, tests), and then zod never runs.
    // Skipping this made a centered headline render flush-left and run off the
    // right edge — caught only by looking at the exported frame.
    var J = {
      left: ParagraphJustification.LEFT_JUSTIFY,
      center: ParagraphJustification.CENTER_JUSTIFY,
      right: ParagraphJustification.RIGHT_JUSTIFY
    };
    var just = params.justification || "center";
    if (J[just]) td.justification = J[just];
    tp.setValue(td);
    return td;
  }

  // ===== Public API =====

  function create_composition(params) {
    var proj = getActiveProject();
    var comp = proj.items.addComp(
      params.name || "New Comp",
      params.width || 1920,
      params.height || 1080,
      params.pixelAspect || 1.0,
      params.duration || 10,
      params.frameRate || 30
    );
    if (params.backgroundColor) {
      comp.bgColor = params.backgroundColor;
    }
    return { compName: comp.name, width: comp.width, height: comp.height, duration: comp.duration };
  }

  function get_project_info(params) {
    var proj = getActiveProject();
    var comps = [];
    for (var i = 1; i <= proj.numItems; i++) {
      var item = proj.item(i);
      if (item instanceof CompItem) {
        comps.push({ name: item.name, width: item.width, height: item.height, duration: item.duration, frameRate: item.frameRate });
      }
    }
    return {
      projectName: proj.file ? proj.file.name : "Untitled",
      saved: !!proj.file,
      numItems: proj.numItems,
      comps: comps
    };
  }

  function list_compositions(params) {
    var proj = getActiveProject();
    var comps = [];
    for (var i = 1; i <= proj.numItems; i++) {
      var item = proj.item(i);
      if (item instanceof CompItem) {
        comps.push({ name: item.name, width: item.width, height: item.height, duration: item.duration, frameRate: item.frameRate });
      }
    }
    return comps;
  }

  function add_text_layer(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);

    var layer = comp.layers.addText(params.text || "Text");
    layer.name = params.name || "Text Layer";

    if (params.position) layer.property("Transform").property("Position").setValue(params.position);

    var textDoc = applyTextStyle(layer, params);

    return {
      layerIndex: layer.index,
      layerName: layer.name,
      // Echo what AE actually resolved. NOTE: a variable-font instance name
      // (e.g. "SpaceGrotesk-Light_Bold") echoes back unchanged but renders the
      // master weight — the echo is NOT proof. Verify with export_frame.
      font: textDoc.font,
      fontSize: textDoc.fontSize,
      tracking: textDoc.tracking
    };
  }

  function add_shape_layer(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);

    var layer = comp.layers.addShape();
    layer.name = params.name || "Shape Layer";

    // Every property here is addressed by matchName. The old code used display
    // names ("Contents"/"Size"/"Color") and the wrong group matchName
    // ("ADBE Vector Shape - Group"), so it blew up with
    // "TypeError: null is not an object" and no shape was ever created.
    var contents = layer.property("ADBE Root Vectors Group");
    var group = contents.addProperty("ADBE Vector Group");
    group.name = params.name || params.type || "Rectangle";
    var gc = group.property("ADBE Vectors Group");

    var shapePath;
    if (params.type === "ellipse") {
      shapePath = gc.addProperty("ADBE Vector Shape - Ellipse");
      if (params.size) shapePath.property("ADBE Vector Ellipse Size").setValue(params.size);
    } else if (params.type === "polygon" || params.type === "star") {
      shapePath = gc.addProperty("ADBE Vector Shape - Star");
      shapePath.property("ADBE Vector Star Type").setValue(params.type === "star" ? 1 : 2);
      if (params.polygonPoints) shapePath.property("ADBE Vector Star Points").setValue(params.polygonPoints);
      if (params.starInnerRadius) shapePath.property("ADBE Vector Star Inner Radius").setValue(params.starInnerRadius);
      if (params.starOuterRadius) shapePath.property("ADBE Vector Star Outer Radius").setValue(params.starOuterRadius);
      else if (params.size) shapePath.property("ADBE Vector Star Outer Radius").setValue(params.size[0] / 2);
    } else {
      shapePath = gc.addProperty("ADBE Vector Shape - Rect");
      if (params.size) shapePath.property("ADBE Vector Rect Size").setValue(params.size);
      if (params.roundness) shapePath.property("ADBE Vector Rect Roundness").setValue(params.roundness);
    }

    // Fill: AE wants RGBA (4 components) here, and 0..1 floats.
    var fill = gc.addProperty("ADBE Vector Graphic - Fill");
    if (params.fillColor) {
      var fc = normColor(params.fillColor);
      fill.property("ADBE Vector Fill Color").setValue([fc[0], fc[1], fc[2], 1]);
    }
    if (params.opacity !== undefined && params.opacity !== null) {
      fill.property("ADBE Vector Fill Opacity").setValue(params.opacity);
    }

    if (params.strokeColor || params.strokeWidth) {
      var stroke = gc.addProperty("ADBE Vector Graphic - Stroke");
      if (params.strokeColor) {
        var sc = normColor(params.strokeColor);
        stroke.property("ADBE Vector Stroke Color").setValue([sc[0], sc[1], sc[2], 1]);
      }
      if (params.strokeWidth) stroke.property("ADBE Vector Stroke Width").setValue(params.strokeWidth);
    }

    // Shape position belongs on the LAYER transform, not the path — putting it
    // on the path is what made shapes land in the wrong place.
    if (params.position) layer.property("Transform").property("Position").setValue(params.position);

    if (params.transform) {
      var xf = layer.property("Transform");
      if (params.transform.position) xf.property("Position").setValue(params.transform.position);
      if (params.transform.scale) xf.property("Scale").setValue(params.transform.scale);
      if (params.transform.rotation) xf.property("Rotation").setValue(params.transform.rotation);
      if (params.transform.opacity) xf.property("Opacity").setValue(params.transform.opacity);
    }

    return { layerIndex: layer.index, layerName: layer.name };
  }

  function add_solid_layer(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);

    var color = params.color || [1, 1, 1];
    var layer = comp.layers.addSolid(color, params.name || "Solid", comp.width, comp.height, comp.pixelAspect);
    return { layerIndex: layer.index, layerName: layer.name };
  }

  function set_layer_transform(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);

    var layer = findLayer(comp, params.layer);
    if (!layer) throw new Error("Layer not found: " + params.layer);

    var xf = layer.property("Transform");
    if (params.position) xf.property("Position").setValue(params.position);
    if (params.scale) xf.property("Scale").setValue(params.scale);
    if (params.rotation !== undefined) xf.property("Rotation").setValue(params.rotation);
    if (params.opacity !== undefined) xf.property("Opacity").setValue(params.opacity);
    if (params.anchorPoint) xf.property("Anchor Point").setValue(params.anchorPoint);

    return { success: true };
  }

  function add_keyframe(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);

    var layer = findLayer(comp, params.layer);
    if (!layer) throw new Error("Layer not found: " + params.layer);

    var prop = getProperty(layer, params.property);
    if (!prop) throw new Error("Property not found: " + params.property);

    prop.setValueAtTime(params.time, params.value);
    return { success: true, time: params.time, value: params.value };
  }

  function add_keyframes(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);

    var layer = findLayer(comp, params.layer);
    if (!layer) throw new Error("Layer not found: " + params.layer);

    var prop = getProperty(layer, params.property);
    if (!prop) throw new Error("Property not found: " + params.property);

    var keyframes = params.keyframes || [];
    for (var i = 0; i < keyframes.length; i++) {
      var kf = keyframes[i];
      prop.setValueAtTime(kf.time, kf.value);
    }
    return { success: true, count: keyframes.length };
  }

  function set_expression(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);

    var layer = findLayer(comp, params.layer);
    if (!layer) throw new Error("Layer not found: " + params.layer);

    var prop = getProperty(layer, params.property);
    if (!prop) throw new Error("Property not found: " + params.property);

    prop.expression = params.expression;
    return { success: true };
  }

  function apply_effect(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);

    var layer = findLayer(comp, params.layer);
    if (!layer) throw new Error("Layer not found: " + params.layer);

    var effects = layer.property("Effects");
    var effect = effects.addProperty(params.effectMatchName || params.effectName);
    if (!effect) throw new Error("Effect not found: " + (params.effectMatchName || params.effectName));

    if (params.parameters) {
      for (var paramName in params.parameters) {
        var paramProp = effect.property(paramName);
        if (paramProp) paramProp.setValue(params.parameters[paramName]);
      }
    }

    return { effectName: effect.name, effectIndex: effect.propertyIndex };
  }

  function apply_preset(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);

    var layer = findLayer(comp, params.layer);
    if (!layer) throw new Error("Layer not found: " + params.layer);

    if (!params.presetPath) throw new Error("presetPath required");

    var file = new File(params.presetPath);
    if (!file.exists) throw new Error("Preset file not found: " + params.presetPath);

    layer.applyPreset(file);
    return { success: true };
  }

  function import_footage(params) {
    var proj = getActiveProject();
    var file = new File(params.filePath);
    if (!file.exists) throw new Error("File not found: " + params.filePath);

    var importOptions = new ImportOptions(file);
    if (!importOptions.canImportAs(ImportAsType.FOOTAGE)) {
      throw new Error("AE cannot import this file as footage: " + params.filePath);
    }

    // INVALIDACION DE CACHE (verificado 2026-07-26): si un archivo cambia en
    // disco pero conserva el nombre, AE sigue mostrando el ANTERIOR (parece que
    // el parametro que cambiaste no hace nada). Ocurrio con PNGs temporales
    // regenerados con otro recorte. Con reload:true, si el item YA existe en el
    // proyecto (mismo fsName), se refresca desde disco en vez de re-importar.
    // Alternativa sin este flag: usar nombres de archivo UNICOS por version.
    var item = null, reloaded = false;
    if (params.reload === true) {
      var target = file.fsName;
      for (var qi = 1; qi <= proj.numItems; qi++) {
        var it = proj.item(qi);
        if (it instanceof FootageItem && it.mainSource && it.mainSource.file &&
            it.mainSource.file.fsName === target) {
          // mainSource.reload() si existe; si no, replace(file) re-lee de disco.
          try {
            if (typeof it.mainSource.reload === "function") it.mainSource.reload();
            else it.replace(file);
          } catch (er) { it.replace(file); }
          item = it; reloaded = true;
          break;
        }
      }
    }

    // BUG (fixed 2026-07-25): the old code threw away importFile()'s return
    // value and grabbed proj.item(proj.numItems). The new item is NOT always
    // last, so it returned unrelated items (once a solid named VELO_CIERRE),
    // making a successful import look like a failure.
    if (!item) {
      app.beginSuppressDialogs();
      try { item = proj.importFile(importOptions); }
      finally { app.endSuppressDialogs(false); }
    }
    if (!item) throw new Error("Import returned nothing: " + params.filePath);

    var res = {
      itemName: item.name,
      itemType: String(item.typeName),
      width: item.width || null,
      height: item.height || null,
      duration: item.duration || null,
      hasAudio: item.hasAudio === true,
      reloaded: reloaded
    };

    // Optionally drop it straight into a comp — import alone never did this,
    // so callers always needed a second scripted step.
    if (params.comp) {
      var comp = findComp(params.comp);
      if (!comp) throw new Error("Composition not found: " + params.comp);
      var layer = comp.layers.add(item);
      if (params.layerName) layer.name = params.layerName;
      if (params.startTime !== undefined && params.startTime !== null) layer.startTime = params.startTime;
      if (params.fillFrame && item.width && item.height) {
        // Scale to COVER the comp (crop overflow) — the 16:9 -> 9:16 case.
        var s = Math.max(comp.width / item.width, comp.height / item.height) * 100;
        layer.property("Transform").property("Scale").setValue([s, s]);
        layer.property("Transform").property("Position").setValue([comp.width / 2, comp.height / 2]);
        res.scaleApplied = s;
      } else if (params.scale) {
        layer.property("Transform").property("Scale").setValue([params.scale, params.scale]);
      }
      res.layerIndex = layer.index;
      res.layerName = layer.name;
    }
    return res;
  }

  function add_to_render_queue(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);

    var rqItem = app.project.renderQueue.items.add(comp);
    if (params.outputPath) {
      rqItem.outputModule(1).file = new File(params.outputPath);
    }
    if (params.template) {
      rqItem.applyTemplate(params.template);
    }
    return { rqIndex: rqItem.index, compName: comp.name };
  }

  function export_frame(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);

    var time = params.time || 0;
    var outPath = params.outputPath || (Folder.desktop.fsName + "/dits_frame_" + Date.now() + ".png");
    var file = new File(outPath);

    // Make sure the destination folder exists before writing.
    if (file.parent && !file.parent.exists) file.parent.create();
    // Delete any stale file first, so the existence-poll below detects the FRESH
    // write and never returns a previous render.
    if (file.exists) file.remove();

    comp.saveFrameToPng(time, file);

    // saveFrameToPng returns BEFORE the PNG is fully on disk. Waiting for
    // "exists && length > 0" is not enough: it reported 98489 bytes for a file
    // that ended up at 787625 (measured 2026-07-25), so a reader that trusts
    // the response can parse a truncated image.
    // Wait until the size STOPS changing, then verify the PNG really ends in IEND.
    var waited = 0, STEP = 100, MAX = 20000;
    var last = -1, stable = 0;
    while (waited < MAX) {
      file = new File(outPath);
      if (file.exists && file.length > 0) {
        if (file.length === last) {
          stable++;
          if (stable >= 3 && pngComplete(file)) break;
        } else {
          stable = 0;
        }
        last = file.length;
      }
      $.sleep(STEP);
      waited += STEP;
    }
    if (!file.exists || file.length === 0) {
      throw new Error("Frame export timed out (file not written): " + outPath);
    }
    if (!pngComplete(file)) {
      throw new Error("Frame export incomplete (no IEND chunk): " + outPath);
    }

    return { outputPath: file.fsName, time: time, bytes: file.length, verified: true };
  }

  function add_audio_layer(params) {
    var proj = getActiveProject();
    var file = new File(params.filePath);
    if (!file.exists) throw new Error("File not found: " + params.filePath);
    // Suppress AE's interpret-footage / frame-rate modal dialogs, which freeze
    // the whole app when importing video via script.
    app.beginSuppressDialogs();
    var item;
    try { item = proj.importFile(new ImportOptions(file)); }
    finally { app.endSuppressDialogs(false); }
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);
    var layer = comp.layers.add(item);
    if (params.startTime !== undefined && params.startTime !== null) layer.startTime = params.startTime;
    if (params.name) layer.name = params.name;
    return { layerIndex: layer.index, layerName: layer.name, duration: item.duration };
  }

  function set_comp_duration(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);
    comp.duration = params.duration;
    return { comp: comp.name, duration: comp.duration };
  }

  function render_comp(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);
    var rq = app.project.renderQueue;
    // Don't re-render anything already queued.
    for (var i = 1; i <= rq.numItems; i++) { try { rq.item(i).render = false; } catch (e) {} }
    var rqItem = rq.items.add(comp);
    var om = rqItem.outputModule(1);
    if (params.template) { try { om.applyTemplate(params.template); } catch (e) {} }
    var outPath = params.outputPath || (Folder.desktop.fsName + "/" + comp.name + ".mov");
    var outFile = new File(outPath);
    if (outFile.parent && !outFile.parent.exists) outFile.parent.create();
    if (outFile.exists) outFile.remove();
    om.file = outFile;
    rqItem.render = true;
    rq.render();
    outFile = new File(outPath);
    return { outputPath: outFile.fsName, comp: comp.name, exists: outFile.exists, bytes: outFile.exists ? outFile.length : 0 };
  }

  function add_scrim(params) {
    // Text over footage is illegible without this. Codified after a real miss:
    // a caption vanished completely against the white side of a train.
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);
    var below = params.belowLayer || "BROLL";
    var name = params.name || "INVENT_SCRIM";

    // Keep the LAYER OBJECT, never an index: addSolid inserts at index 1 and
    // shifts everything, so a previously-computed index points elsewhere. That
    // exact bug put the scrim on top of the headline and greyed it out.
    var target = findLayer(comp, below);
    if (!target) throw new Error("Layer not found (nothing to scrim): " + below);

    for (var i = comp.numLayers; i >= 1; i--) {
      if (comp.layer(i).name === name) comp.layer(i).remove();
    }
    var color = params.color ? normColor(params.color) : [0, 0, 0];
    var solid = comp.layers.addSolid(color, name, comp.width, comp.height, 1);
    solid.property("Transform").property("Opacity").setValue(
      params.opacity === undefined || params.opacity === null ? 48 : params.opacity);
    solid.moveBefore(target);

    var order = [];
    for (var j = 1; j <= comp.numLayers; j++) order.push(comp.layer(j).name);
    return { name: name, opacity: solid.property("Transform").property("Opacity").value, order: order };
  }

  function set_layer_timing(params) {
    // Cutting a reel needs per-layer timing: which slice of the clip plays, and
    // when it plays in the comp. Without this every edit had to go through the
    // escape hatch.
    //
    // TRAMPA DE INDICES DE CAPA (falla en SILENCIO): addSolid/addText insertan
    // en el indice 1 y DESPLAZAN todo lo demas, asi que un indice calculado
    // ANTES de insertar ya apunta a otra capa. Paso de verdad: un scrim quedo
    // encima del titular y lo dejo gris, sin ningun error. REGLA: guardar
    // SIEMPRE la REFERENCIA al objeto capa, nunca el indice. Por eso findLayer
    // devuelve el objeto y aqui operamos sobre `layer`, no sobre un numero.
    // (Aplica a cualquier helper que inserte o reordene capas: add_scrim,
    // add_captions, add_mask.)
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);
    var layer = findLayer(comp, params.layer);
    if (!layer) throw new Error("Layer not found: " + params.layer);

    // sourceStart = where inside the clip the visible slice begins.
    // Set startTime first so in/out land on the right frames.
    if (params.sourceStart !== undefined && params.sourceStart !== null &&
        params.compIn !== undefined && params.compIn !== null) {
      layer.startTime = params.compIn - params.sourceStart;
    } else if (params.startTime !== undefined && params.startTime !== null) {
      layer.startTime = params.startTime;
    }
    if (params.compIn !== undefined && params.compIn !== null) layer.inPoint = params.compIn;
    if (params.compOut !== undefined && params.compOut !== null) layer.outPoint = params.compOut;

    return {
      layer: layer.name,
      startTime: layer.startTime,
      inPoint: layer.inPoint,
      outPoint: layer.outPoint,
      duration: layer.outPoint - layer.inPoint
    };
  }

  function set_audio_level(params) {
    // Without this, imported music sits at 0 dB and buries the voice.
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);
    var layer = findLayer(comp, params.layer);
    if (!layer) throw new Error("Layer not found: " + params.layer);
    var audio = layer.property("ADBE Audio Group");
    if (!audio) throw new Error("Layer has no audio: " + params.layer);
    var levels = audio.property("ADBE Audio Levels");

    var db = params.levelDb === undefined || params.levelDb === null ? 0 : params.levelDb;

    if (params.fadeInSec || params.fadeOutSec) {
      var start = layer.inPoint, end = layer.outPoint;
      var SILENT = -48;
      if (params.fadeInSec) {
        levels.setValueAtTime(start, [SILENT, SILENT]);
        levels.setValueAtTime(start + params.fadeInSec, [db, db]);
      } else {
        levels.setValueAtTime(start, [db, db]);
      }
      if (params.fadeOutSec) {
        levels.setValueAtTime(end - params.fadeOutSec, [db, db]);
        levels.setValueAtTime(end, [SILENT, SILENT]);
      }
    } else {
      levels.setValue([db, db]);
    }
    return { layer: layer.name, levelDb: db, fadeInSec: params.fadeInSec || 0, fadeOutSec: params.fadeOutSec || 0 };
  }

  // ===== Helpers de keyframes / timeline =====

  function round3(x) { return Math.round(x * 1000) / 1000; }

  function keyIndexAtTime(prop, t) {
    for (var i = 1; i <= prop.numKeys; i++) {
      if (Math.abs(prop.keyTime(i) - t) < 0.0006) return i;
    }
    return 0;
  }

  function easeKey(prop, ki, inSpeed, inInfl, outSpeed, outInfl) {
    // setTemporalEaseAtKey EXIGE un KeyframeEase por dimension del valor (Scale
    // en un comp 2D = [x,y] -> 2). Pasar una sola rompe con "wrong number of
    // eases". Por eso construimos el array segun prop.value.length.
    var dims = 1;
    try { dims = prop.value.length || 1; } catch (e) {}
    var ins = [], outs = [];
    for (var d = 0; d < dims; d++) {
      ins.push(new KeyframeEase(inSpeed, inInfl));
      outs.push(new KeyframeEase(outSpeed, outInfl));
    }
    prop.setInterpolationTypeAtKey(ki, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER);
    prop.setTemporalEaseAtKey(ki, ins, outs);
  }

  function setHold(prop) {
    for (var k = 1; k <= prop.numKeys; k++) {
      prop.setInterpolationTypeAtKey(k, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD);
    }
  }

  // ===== Metodologia viral (mascaras, punch, captions, auditoria) =====

  function add_mask(params) {
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);
    var layer = findLayer(comp, params.layer);
    if (!layer) throw new Error("Layer not found: " + params.layer);

    // ── TRAMPA (a), verificada en vivo 2026-07-26 ──
    // La mascara vive en el ESPACIO DE LA CAPA SIN ESCALAR. Si la capa esta al
    // 28%, un radio de 150px se renderiza como 42px. Para que se vea del tamano
    // pedido EN PANTALLA hay que dividir por la escala de la capa:
    //   r = radio_deseado / (escala/100)
    var scale = [100, 100];
    try { scale = layer.property("Transform").property("Scale").value; } catch (e) {}
    var sx = scale[0] ? scale[0] / 100 : 1;
    var sy = scale[1] ? scale[1] / 100 : 1;

    // ── TRAMPA (b), verificada en vivo 2026-07-26 ──
    // Los vertices se centran en el ANCHOR de la capa, es decir en
    // (src.width/2, src.height/2). Centrar en [0,0] pega la mascara al borde
    // superior-izquierdo del footage. src = dimensiones de la FUENTE (sin escalar).
    var sw = layer.width, sh = layer.height;
    var cx = sw / 2, cy = sh / 2;

    var size = params.size || [300, 300];
    var rx = (size[0] / 2) / sx;   // medio-ancho DESEADO en pantalla, compensado
    var ry = (size[1] / 2) / sy;   // medio-alto  DESEADO en pantalla, compensado

    var verts, inT, outT;
    var shapeType = params.shape || "ellipse";
    if (shapeType === "rect" || shapeType === "rectangle") {
      verts = [[cx - rx, cy - ry], [cx + rx, cy - ry], [cx + rx, cy + ry], [cx - rx, cy + ry]];
      inT = [[0, 0], [0, 0], [0, 0], [0, 0]];
      outT = [[0, 0], [0, 0], [0, 0], [0, 0]];
    } else {
      // Circulo/elipse con tangentes bezier: k = r * 0.5523.
      var kx = rx * 0.5523, ky = ry * 0.5523;
      verts = [[cx, cy - ry], [cx + rx, cy], [cx, cy + ry], [cx - rx, cy]];
      inT  = [[-kx, 0], [0, -ky], [kx, 0], [0, ky]];
      outT = [[kx, 0], [0, ky], [-kx, 0], [0, -ky]];
    }

    var mShape = new Shape();
    mShape.vertices = verts;
    mShape.inTangents = inT;
    mShape.outTangents = outT;
    mShape.closed = true;

    var masks = layer.property("ADBE Mask Parade");
    var mask = masks.addProperty("ADBE Mask Atom");
    if (params.name) mask.name = params.name;
    mask.property("ADBE Mask Shape").setValue(mShape);

    // Feather tambien vive en espacio de capa -> se compensa por la escala.
    if (params.feather !== undefined && params.feather !== null) {
      mask.property("ADBE Mask Feather").setValue([params.feather / sx, params.feather / sy]);
    }
    if (params.opacity !== undefined && params.opacity !== null) {
      mask.property("ADBE Mask Opacity").setValue(params.opacity);
    }
    if (params.inverted === true) mask.inverted = true;

    return {
      layer: layer.name,
      mask: mask.name,
      shape: shapeType,
      sizeOnScreen: [round3(rx * 2 * sx), round3(ry * 2 * sy)],
      sizeDrawnInLayer: [round3(rx * 2), round3(ry * 2)],
      layerScalePct: [round3(sx * 100), round3(sy * 100)],
      centeredOn: [cx, cy]
    };
  }

  function punch_zoom(params) {
    // Zoom rapido sobre el momento clave. Marca enfasis sin cortar. Sube la
    // retencion. Deja los keyframes de escala existentes intactos: solo ANADE
    // dos en la ventana del punch.
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);
    var layer = findLayer(comp, params.layer);
    if (!layer) throw new Error("Layer not found: " + params.layer);

    var t = params.time || 0;
    var dur = params.dur || 0.25;
    var from = params.from === undefined || params.from === null ? 112 : params.from;
    var to = params.to === undefined || params.to === null ? 100 : params.to;

    var sc = layer.property("Transform").property("Scale");
    var base = sc.value;
    var ratioY = (base[0] && base[0] !== 0) ? base[1] / base[0] : 1;

    sc.setValueAtTime(t, [from, from * ratioY]);
    sc.setValueAtTime(t + dur, [to, to * ratioY]);

    // Easing: sale rapido del pico, ASIENTA suave en el valor final (easy-ease
    // out fuerte en el 2o key) -> el "snap" caracteristico del punch.
    var k1 = keyIndexAtTime(sc, t);
    var k2 = keyIndexAtTime(sc, t + dur);
    try { if (k1) easeKey(sc, k1, 0, 15, 0, 20); } catch (e) {}
    try { if (k2) easeKey(sc, k2, 0, 85, 0, 15); } catch (e2) {}

    return { layer: layer.name, time: round3(t), dur: dur, from: from, to: to, numKeys: sc.numKeys };
  }

  function highlightActiveWords(layer, cue, accent) {
    // Karaoke real: un animador de Fill Color en ACENTO + un Range Selector por
    // INDICE de PALABRA. Se keyframea (HOLD) el indice para que el acento salte
    // palabra por palabra en sync con la voz. El resto del cue queda en pleno.
    // matchNames verificados en vivo 2026-07-26 (probe del Range Selector).
    var an = layer.property("ADBE Text Properties").property("ADBE Text Animators").addProperty("ADBE Text Animator");
    an.name = "activa";
    var fill = an.property("ADBE Text Animator Properties").addProperty("ADBE Text Fill Color");
    fill.setValue([accent[0], accent[1], accent[2], 1]);

    var sel = an.property("ADBE Text Selectors").addProperty("ADBE Text Selector");
    var adv = sel.property("ADBE Text Range Advanced");
    adv.property("ADBE Text Range Units").setValue(2); // 2 = Index
    adv.property("ADBE Text Range Type2").setValue(3); // 3 = Words (indexa por palabra)

    var iStart = sel.property("ADBE Text Index Start");
    var iEnd = sel.property("ADBE Text Index End");
    var words = cue.words;
    for (var i = 0; i < words.length; i++) {
      var wt = words[i].s;
      iStart.setValueAtTime(wt, i);
      iEnd.setValueAtTime(wt, i + 1);
    }
    setHold(iStart);
    setHold(iEnd);
  }

  function add_captions(params) {
    // LA tecnica de mayor retencion: subtitulos palabra por palabra, con la
    // palabra activa en el acento de marca. Tipografia y color SIEMPRE los manda
    // el host desde marcas[<marca>] (la identidad NO se inventa aqui).
    // Obligatorio por criterio: stroke negro + zona segura (nada en los 400px de
    // abajo ni en los 130px de la derecha).
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);
    var cues = params.cues || [];
    if (!cues.length) throw new Error("add_captions: sin cues");

    var font = params.fontFamily || "SpaceGrotesk-Bold";
    var fontSize = params.fontSize || 76;
    var plain = params.textColor ? normColor(params.textColor) : [1, 1, 1];
    var accent = params.accentColor ? normColor(params.accentColor) : [0, 0.83, 1];
    var strokeW = params.strokeWidth === undefined || params.strokeWidth === null ? 8 : params.strokeWidth;
    // Centro-x; y por defecto en el tercio inferior PERO por encima de los 400px
    // de botones (para 1920 -> y=1180, dentro de zona_util y_max 1520).
    var pos = params.position || [comp.width / 2, comp.height - 740];
    // "word" (una palabra en acento, a prueba de balas) | "phrase" (1-3 palabras,
    // activa resaltada por Range Selector). Si el cue trae words[], default phrase.
    var mode = params.mode || (cues[0] && cues[0].words && cues[0].words.length > 1 ? "phrase" : "word");

    var made = [];
    for (var i = 0; i < cues.length; i++) {
      var cue = cues[i];
      var layer = comp.layers.addText(cue.text || "");
      layer.name = "CAP_" + (i + 1);
      var tp = layer.property("Source Text");
      var td = tp.value;
      td.font = font;
      td.fontSize = fontSize;
      td.applyFill = true;
      td.fillColor = (mode === "word") ? accent : plain;
      td.justification = ParagraphJustification.CENTER_JUSTIFY;
      if (strokeW > 0) {
        td.applyStroke = true;
        td.strokeColor = [0, 0, 0];
        td.strokeWidth = strokeW;
        td.strokeOverFill = false;
      }
      if (params.tracking !== undefined && params.tracking !== null) td.tracking = params.tracking;
      tp.setValue(td);
      layer.property("Transform").property("Position").setValue(pos);

      layer.inPoint = cue.start;
      layer.outPoint = cue.end;

      // Pop de entrada -> da el "beat" y sube la retencion (no lineal).
      if (params.pop !== false) {
        var sc = layer.property("Transform").property("Scale");
        sc.setValueAtTime(cue.start, [86, 86]);
        sc.setValueAtTime(cue.start + 0.12, [100, 100]);
        var kp = keyIndexAtTime(sc, cue.start + 0.12);
        try { if (kp) easeKey(sc, kp, 0, 80, 0, 20); } catch (e) {}
      }

      if (mode === "phrase" && cue.words && cue.words.length) {
        try { highlightActiveWords(layer, cue, accent); } catch (e3) {}
      }
      made.push(layer.name);
    }
    return { comp: comp.name, cues: cues.length, layers: made, mode: mode, position: pos, fontFamily: font };
  }

  function audit_timeline(params) {
    // NO edita: informa. Equivalente TEMPORAL del rubric (que juzga frames).
    // Recorre la timeline y reporta tramos muertos, hook sin movimiento, y
    // cobertura de subtitulos. El check de LOOP (primer vs ultimo plano) se hace
    // host-side con diff de frames (dits_audit_retention), no aqui.
    var comp = findComp(params.comp);
    if (!comp) throw new Error("Composition not found: " + params.comp);
    var fps = comp.frameRate, dur = comp.duration;

    var changeTimes = [0];
    var textSpans = [];
    var hasEarlyMotion = false;
    var hookThresh = (params.hookFrames || 3) / fps;

    for (var i = 1; i <= comp.numLayers; i++) {
      var L = comp.layer(i);
      var inP = L.inPoint, outP = L.outPoint;
      // in/out de capa = cambio visual (corte/aparicion)
      if (inP > 0.0001 && inP < dur) changeTimes.push(inP);
      if (outP > 0.0001 && outP < dur) changeTimes.push(outP);

      var isText = false;
      try { isText = (L.property("Source Text") !== null); } catch (e) {}
      if (isText) textSpans.push({ inP: inP, outP: outP });

      var xf = null; try { xf = L.property("Transform"); } catch (e2) {}
      if (xf) {
        var names = ["Position", "Scale", "Rotation", "Opacity"];
        for (var p = 0; p < names.length; p++) {
          var pr = null; try { pr = xf.property(names[p]); } catch (e3) {}
          if (!pr) continue;
          if (pr.numKeys > 0) {
            for (var k = 1; k <= pr.numKeys; k++) {
              var kt = pr.keyTime(k);
              if (kt > 0.0001 && kt < dur) changeTimes.push(kt);
              if (kt <= hookThresh + 0.0001) hasEarlyMotion = true;
            }
          }
          // wiggle/expresion = movimiento continuo desde el in de la capa
          if (pr.expressionEnabled && pr.expression && pr.expression.length > 0) {
            if (inP <= hookThresh + 0.0001) hasEarlyMotion = true;
          }
        }
      }
    }
    changeTimes.push(dur);
    changeTimes.sort(function (a, b) { return a - b; });

    var maxGap = params.maxGap || 4;
    var deadZones = [];
    for (var c = 1; c < changeTimes.length; c++) {
      var gap = changeTimes[c] - changeTimes[c - 1];
      if (gap > maxGap + 0.0001) {
        deadZones.push({ from: round3(changeTimes[c - 1]), to: round3(changeTimes[c]), gap: round3(gap) });
      }
    }

    // cobertura de subtitulos (merge de spans de texto)
    textSpans.sort(function (a, b) { return a.inP - b.inP; });
    var covered = 0, curIn = -1, curOut = -1;
    for (var s = 0; s < textSpans.length; s++) {
      var sp = textSpans[s];
      if (sp.inP > curOut) { if (curOut > curIn) covered += (curOut - curIn); curIn = sp.inP; curOut = sp.outP; }
      else if (sp.outP > curOut) curOut = sp.outP;
    }
    if (curOut > curIn) covered += (curOut - curIn);

    // si el host pasa voiceRegions -> tramos con voz SIN subtitulo
    var voiceGaps = [];
    if (params.voiceRegions && params.voiceRegions.length) {
      for (var v = 0; v < params.voiceRegions.length; v++) {
        var vr = params.voiceRegions[v], hit = false;
        for (var s2 = 0; s2 < textSpans.length; s2++) {
          if (textSpans[s2].inP < vr.end && textSpans[s2].outP > vr.start) { hit = true; break; }
        }
        if (!hit) voiceGaps.push({ from: round3(vr.start), to: round3(vr.end) });
      }
    }

    return {
      comp: comp.name,
      duration: round3(dur),
      fps: fps,
      numLayers: comp.numLayers,
      numTextLayers: textSpans.length,
      caption_coverage_s: round3(covered),
      max_gap_s: maxGap,
      dead_zones: deadZones,
      voice_without_captions: voiceGaps,
      checks: {
        sin_tramos_muertos: deadZones.length === 0,
        hook_con_movimiento: hasEarlyMotion,
        captions_presentes: params.voiceRegions ? (voiceGaps.length === 0) : (textSpans.length > 0)
      }
    };
  }

  return {
    create_composition: create_composition,
    get_project_info: get_project_info,
    list_compositions: list_compositions,
    add_text_layer: add_text_layer,
    add_shape_layer: add_shape_layer,
    add_solid_layer: add_solid_layer,
    set_layer_transform: set_layer_transform,
    add_keyframe: add_keyframe,
    add_keyframes: add_keyframes,
    set_expression: set_expression,
    apply_effect: apply_effect,
    apply_preset: apply_preset,
    import_footage: import_footage,
    add_to_render_queue: add_to_render_queue,
    export_frame: export_frame,
    add_audio_layer: add_audio_layer,
    set_comp_duration: set_comp_duration,
    render_comp: render_comp,
    add_scrim: add_scrim,
    set_audio_level: set_audio_level,
    set_layer_timing: set_layer_timing,
    add_mask: add_mask,
    punch_zoom: punch_zoom,
    add_captions: add_captions,
    audit_timeline: audit_timeline
  };
})();