// Dits MCP Bridge - Premiere Pro ExtendScript Library (ES3 + QE DOM)
// This file is copied to cep-panels/premiere-pro/jsx/main.jsx

var PRLib = (function() {
  "use strict";

  // ===== Core Helpers =====

  function getProject() { return app.project; }

  function getActiveSequence() { return app.project.activeSequence; }

  function findProjectItem(name) {
    var items = app.project.rootItem.children;
    for (var i = 0; i < items.numItems; i++) {
      var item = items[i];
      if (item.name === name) return item;
    }
    return null;
  }

  function findSequence(name) {
    var items = app.project.rootItem.children;
    for (var i = 0; i < items.numItems; i++) {
      var item = items[i];
      if (item.type === ProjectItemType.SEQUENCE && item.name === name) return item;
    }
    return null;
  }

  function findBin(name) {
    var items = app.project.rootItem.children;
    for (var i = 0; i < items.numItems; i++) {
      var item = items[i];
      if (item.type === ProjectItemType.BIN && item.name === name) return item;
    }
    return null;
  }

  function findClipInSequence(sequence, clipName) {
    // Video tracks
    for (var v = 0; v < sequence.videoTracks.numTracks; v++) {
      var track = sequence.videoTracks[v];
      for (var c = 0; c < track.clips.numItems; c++) {
        var clip = track.clips[c];
        if (clip.name === clipName || clip.projectItem.name === clipName) return clip;
      }
    }
    // Audio tracks
    for (var a = 0; a < sequence.audioTracks.numTracks; a++) {
      var atrack = sequence.audioTracks[a];
      for (var c = 0; c < atrack.clips.numItems; c++) {
        var clip = atrack.clips[c];
        if (clip.name === clipName || clip.projectItem.name === clipName) return clip;
      }
    }
    return null;
  }

  // ===== QE DOM =====

  var qe = null;
  function enableQE() {
    if (!qe) {
      app.enableQE();
      qe = app.qe;
    }
    return qe;
  }

  function getQEClip(sequenceName, clipName) {
    enableQE();
    var seq = qe.project.getSequenceByName(sequenceName);
    if (!seq) return null;
    return seq.getClipByName(clipName);
  }

  // ===== Public API =====

  function get_project_info(params) {
    var proj = getProject();
    return {
      name: proj.name,
      path: proj.path ? proj.path.fsName : null,
      rootItem: proj.rootItem.name,
      numItems: proj.rootItem.children.numItems,
      activeSequence: getActiveSequence() ? getActiveSequence().name : null
    };
  }

  function import_media(params) {
    var files = params.files || [];
    var binName = params.bin;
    var bin = binName ? findBin(binName) : app.project.rootItem;
    if (!bin && binName) {
      bin = app.project.rootItem.createBin(binName);
    }

    var imported = [];
    for (var i = 0; i < files.length; i++) {
      var file = new File(files[i]);
      if (file.exists) {
        var importOpts = new ImportOptions(file);
        if (bin) importOpts.targetBin = bin;
        app.project.importFiles([importOpts]);
        var item = app.project.rootItem.children[app.project.rootItem.children.numItems - 1];
        imported.push({ name: item.name, type: item.type, path: file.fsName });
      }
    }
    return { imported: imported };
  }

  function create_sequence(params) {
    var name = params.name || "Sequence " + (app.project.rootItem.children.numItems + 1);
    var preset = params.preset || "Custom";
    var seq = app.project.createNewSequence(name, preset);
    return { name: seq.name, id: seq.sequenceID };
  }

  function list_sequences(params) {
    var items = app.project.rootItem.children;
    var sequences = [];
    for (var i = 0; i < items.numItems; i++) {
      var item = items[i];
      if (item.type === ProjectItemType.SEQUENCE) {
        sequences.push({ name: item.name, duration: item.duration });
      }
    }
    return { sequences: sequences };
  }

  function add_to_timeline(params) {
    var seq = findSequence(params.sequence);
    if (!seq) throw new Error("Sequence not found: " + params.sequence);

    var clipItem = findProjectItem(params.clip);
    if (!clipItem) throw new Error("Clip not found in project: " + params.clip);

    var track = params.track || 1;
    var startTime = params.startTime || 0;

    if (track > seq.videoTracks.numTracks) {
      for (var i = seq.videoTracks.numTracks; i < track; i++) {
        seq.videoTracks.addTrack();
      }
    }

    var clip = seq.videoTracks[track - 1].insertClip(clipItem, startTime);
    if (params.inPoint !== undefined) clip.setInPoint(params.inPoint, true);
    if (params.outPoint !== undefined) clip.setOutPoint(params.outPoint, true);

    return { clipName: clip.name, track: track, startTime: startTime };
  }

  function set_clip_in_out(params) {
    var seq = findSequence(params.sequence);
    if (!seq) throw new Error("Sequence not found: " + params.sequence);

    var clip = findClipInSequence(seq, params.clip);
    if (!clip) throw new Error("Clip not found in sequence: " + params.clip);

    if (params.inPoint !== undefined) clip.setInPoint(params.inPoint, true);
    if (params.outPoint !== undefined) clip.setOutPoint(params.outPoint, true);

    return { clipName: clip.name, inPoint: clip.inPoint, outPoint: clip.outPoint };
  }

  function ripple_delete(params) {
    enableQE();
    var seq = qe.project.getSequenceByName(params.sequence);
    if (!seq) throw new Error("Sequence not found: " + params.sequence);

    var trackIndex = params.track - 1;
    seq.rippleDelete(trackIndex, params.startTime, params.endTime);
    return { success: true, track: params.track, start: params.startTime, end: params.endTime };
  }

  function apply_transition(params) {
    var seq = findSequence(params.sequence);
    if (!seq) throw new Error("Sequence not found: " + params.sequence);

    var trans = app.transitions.getTransitionByName(params.transition);
    if (!trans) throw new Error("Transition not found: " + params.transition);

    var cutPoint = params.cutPoint;
    var duration = params.duration || 1.0;

    var track = seq.videoTracks[0];
    for (var i = 0; i < track.clips.numItems; i++) {
      var clip = track.clips[i];
      if (clip.end >= cutPoint && clip.start <= cutPoint) {
        clip.applyTransition(trans, duration);
        return { success: true, transition: trans.name, clip: clip.name };
      }
    }
    throw new Error("No clip found at cut point: " + cutPoint);
  }

  function set_clip_speed(params) {
    enableQE();
    var clip = getQEClip(params.sequence, params.clip);
    if (!clip) throw new Error("Clip not found: " + params.clip + " in " + params.sequence);

    clip.setSpeed(params.speedPercent);
    return { clipName: clip.name, speed: params.speedPercent };
  }

  function add_keyframe(params) {
    var seq = findSequence(params.sequence);
    if (!seq) throw new Error("Sequence not found: " + params.sequence);

    var clip = findClipInSequence(seq, params.clip);
    if (!clip) throw new Error("Clip not found: " + params.clip);

    var effect = clip.getEffect(params.effect);
    if (!effect) throw new Error("Effect not found on clip: " + params.effect);

    var prop = effect.getParameter(params.property);
    if (!prop) throw new Error("Property not found: " + params.property);

    prop.setValueAtTime(params.time, params.value);
    return { success: true, time: params.time, value: params.value };
  }

  function apply_effect(params) {
    enableQE();
    var clip = getQEClip(params.sequence, params.clip);
    if (!clip) throw new Error("Clip not found: " + params.clip + " in " + params.sequence);

    var matchName = params.effectMatchName || params.effectName;
    clip.addEffect(matchName);
    var effect = clip.getEffect(matchName);
    if (!effect) throw new Error("Failed to add effect: " + matchName);

    if (params.parameters) {
      for (var paramName in params.parameters) {
        var prop = effect.getParameter(paramName);
        if (prop) prop.setValue(params.parameters[paramName]);
      }
    }
    return { effectName: effect.name, clip: clip.name };
  }

  function apply_lumetri(params) {
    return apply_effect({
      sequence: params.sequence,
      clip: params.clip,
      effectMatchName: "AE.ADBE Lumetri",
      parameters: params.settings || {}
    });
  }

  function export_sequence(params) {
    var seq = findSequence(params.sequence);
    if (!seq) throw new Error("Sequence not found: " + params.sequence);

    var encoder = app.encoder;
    encoder.encodeSequence(seq, params.outputPath, params.preset || "H.264");
    return { sequence: seq.name, outputPath: params.outputPath, status: "queued" };
  }

  function get_sequence_clips(params) {
    var seq = findSequence(params.sequence);
    if (!seq) throw new Error("Sequence not found: " + params.sequence);

    var clips = [];
    for (var v = 0; v < seq.videoTracks.numTracks; v++) {
      var track = seq.videoTracks[v];
      for (var c = 0; c < track.clips.numItems; c++) {
        var clip = track.clips[c];
        clips.push({
          name: clip.name,
          track: v + 1,
          start: clip.start,
          end: clip.end,
          duration: clip.duration,
          inPoint: clip.inPoint,
          outPoint: clip.outPoint
        });
      }
    }
    for (var a = 0; a < seq.audioTracks.numTracks; a++) {
      var atrack = seq.audioTracks[a];
      for (var c = 0; c < atrack.clips.numItems; c++) {
        var clip = atrack.clips[c];
        clips.push({
          name: clip.name,
          track: "A" + (a + 1),
          start: clip.start,
          end: clip.end,
          duration: clip.duration
        });
      }
    }
    return { clips: clips };
  }

  function add_markers(params) {
    var seq = findSequence(params.sequence);
    if (!seq) throw new Error("Sequence not found: " + params.sequence);

    var markers = params.markers || [];
    var added = [];
    for (var i = 0; i < markers.length; i++) {
      var m = markers[i];
      var marker = seq.markers.createMarker(m.time);
      marker.name = m.comment || "Marker";
      if (m.color) marker.setColor(m.color);
      added.push({ time: m.time, comment: m.comment });
    }
    return { added: added };
  }

  return {
    get_project_info: get_project_info,
    import_media: import_media,
    create_sequence: create_sequence,
    list_sequences: list_sequences,
    add_to_timeline: add_to_timeline,
    set_clip_in_out: set_clip_in_out,
    ripple_delete: ripple_delete,
    apply_transition: apply_transition,
    set_clip_speed: set_clip_speed,
    add_keyframe: add_keyframe,
    apply_effect: apply_effect,
    apply_lumetri: apply_lumetri,
    export_sequence: export_sequence,
    get_sequence_clips: get_sequence_clips,
    add_markers: add_markers,
    qe: {
      enableQE: enableQE,
      getQEClip: getQEClip
    }
  };
})();