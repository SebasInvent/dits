(function () {
  var proj = app.project;
  function fc(n) {
    for (var i = 1; i <= proj.numItems; i++) {
      var it = proj.item(i);
      if (it instanceof CompItem && it.name === n) return it;
    }
    return null;
  }
  // Rebuild MASTER cleanly
  var old = fc("MASTER");
  if (old) old.remove();
  var M = proj.items.addComp("MASTER", 1080, 1920, 1.0, 37.8, 30);
  // 6 slides sequenced at cumulative start times
  var sl = [["S1", 0], ["S2", 3.2], ["S3", 9.4], ["S4", 13.6], ["S5", 21.5], ["S6", 31.4]];
  // add in reverse so z-order reads S1 on top (irrelevant since sequential, but tidy)
  for (var i = sl.length - 1; i >= 0; i--) {
    var c = fc(sl[i][0]);
    if (c) {
      var L = M.layers.add(c);
      L.startTime = sl[i][1];
    }
  }
  // Music bed at -20 dB under the voiceovers
  app.beginSuppressDialogs();
  // OJO: ruta absoluta del Mac de Sebastian, y de Downloads ademas. En otra
  // maquina (o en el propio Mac tras vaciar Downloads) esto falla. Este script
  // arma un carreel concreto ya entregado, asi que se deja como esta y se
  // avisa: para reutilizarlo, mover el audio a media/musica/ y apuntar ahi.
  var mus = proj.importFile(new ImportOptions(new File("/Users/Apple/Downloads/Glass Launch.wav")));
  app.endSuppressDialogs(false);
  var ML = M.layers.add(mus);
  ML.startTime = 0;
  ML.name = "MUSIC";
  var lvl = ML.property("Audio").property("Audio Levels");
  lvl.setValue([-20, -20]);
  // gentle fade-out over the last 1.2s
  lvl.setValueAtTime(36.6, [-20, -20]);
  lvl.setValueAtTime(37.8, [-40, -40]);
})();
