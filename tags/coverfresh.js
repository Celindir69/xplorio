/* New covers show at once in the player: after a cover was embedded, saved into the folder, removed or undone.
   - Volumio keeps every cover it served once in /data/albumart (folder/<path>/extralarge.jpeg: copy of the image file in
     the folder; metadata/<path>/metadata.jpeg: embedded image read with exiftool) and never looks at the folder again.
     clearVolumio deletes these copies for the changed folders; Volumio reads the new image on the next request.
   - Browsers keep a cover under the same address (Volumio sends no usable max-age). Stamps: time of the last cover change per
     folder (cover-stamps.json in the data folder); the interface adds it to the cover address as v=…, so the address changes.
   - the player picks an image file in the folder before the embedded cover (Volumio: cover.jpg, folder.jpg, … any image;
     MPD alone: only cover.png/jpg/jxl/webp): hidingCover names that file, so the editor replaces it instead of writing a
     folder.jpg the player does not look at. */
var fs = require('fs'), path = require('path');

/* Volumio's albumart plugin (albumart.js): these names first, in this order, then any other jpg/png of the folder */
var VOLUMIO_COVERS = ['coverart.jpg', 'albumart.jpg', 'coverart.png', 'albumart.png',
  'cover.JPG', 'Cover.JPG', 'folder.JPG', 'Folder.JPG', 'cover.PNG', 'Cover.PNG', 'folder.PNG', 'Folder.PNG',
  'cover.jpg', 'Cover.jpg', 'folder.jpg', 'Folder.jpg', 'cover.png', 'Cover.png', 'folder.png', 'Folder.png'];
var IMG_RE = /\.(jpe?g|png)$/i;

/* MPD alone (Mac, Windows, Linux): its "albumart" looks only for these, in this order (MPD FileCommands.cxx); folder.jpg
   does not count, without one of these MPD shows the embedded cover */
var MPD_COVERS = ['cover.png', 'cover.jpg', 'cover.jxl', 'cover.webp'];

/* first of list among names; exact spelling first, then any case (Mac, Windows, exFAT find "COVER.jpg" as "cover.jpg") */
function pick(names, list) {
  var have = Object.create(null), lower = names.map(function(n){ return n.toLowerCase(); });
  names.forEach(function(n){ have[n] = true; });
  for (var i = 0; i < list.length; i++) if (have[list[i]]) return list[i];
  for (var k = 0; k < list.length; k++) {
    var at = lower.indexOf(list[k].toLowerCase());
    if (at >= 0) return names[at];
  }
  return null;
}
function visible(names) { return (names || []).filter(function(n){ return n.charAt(0) !== '.'; }); }

/* names: the folder's file names -> the image file the player shows instead of the embedded cover, or null.
   mpd: MPD alone is the player (only cover.*), else Volumio (its list, then any jpg/png) */
function hidingCover(names, mpd) {
  names = visible(names);
  if (mpd) return pick(names, MPD_COVERS);
  return pick(names, VOLUMIO_COVERS) || names.filter(function(n){ return IMG_RE.test(n); })[0] || null;
}

/* the folder's cover image to show in the editor: the one that hides the embedded cover, else folder.jpg & co. */
function folderCover(names, mpd) {
  return hidingCover(names, mpd) || hidingCover(names, false);
}

/* the file a new folder image is written to: the cover image the player picks (cover.jpg before folder.jpg), if it is a
   JPEG; else folder.jpg, which Volumio takes before any other image (back.jpg stays as it is) */
function coverTarget(names, mpd) {
  names = visible(names);
  var c = pick(names, mpd ? MPD_COVERS : VOLUMIO_COVERS);
  return c && /\.jpe?g$/i.test(c) ? c : 'folder.jpg';
}

/* relative folders (below the music folder) -> also their parent (album over CD1/CD2), without duplicates */
function withParents(dirs) {
  var out = [], seen = Object.create(null);
  dirs.forEach(function(d){
    d = String(d || '').replace(/^\/+|\/+$/g, '');
    if (!d || d.split('/').indexOf('..') >= 0) return;
    [d, d.indexOf('/') > 0 ? d.replace(/\/[^\/]*$/, '') : ''].forEach(function(x){ if (x && !seen[x]) { seen[x] = true; out.push(x); } });
  });
  return out;
}

/* delete Volumio's copies of the covers of these folders. root: Volumio's cache (/data/albumart), mnt: the music folder
   as Volumio names it (/mnt). Without the cache folder (Mac, Windows, Linux with MPD) nothing happens. -> number deleted */
function clearVolumio(dirs, root, mnt) {
  root = root || '/data/albumart'; mnt = mnt || '/mnt';
  if (!fs.existsSync(root)) return 0;
  var n = 0;
  withParents(dirs).forEach(function(d){
    var full = path.join(mnt, d);
    [path.join(root, 'folder', full, 'extralarge.jpeg'), path.join(root, 'metadata', full, 'metadata.jpeg')].forEach(function(f){
      try { fs.unlinkSync(f); n++; } catch (e) { /* none cached */ }
    });
  });
  return n;
}

/* ---------- stamps ---------- */
var STAMPS_MAX = 3000;
function Stamps(file) {
  this.file = file;
  this.map = null;
}
Stamps.prototype.load = function() {
  if (this.map) return this.map;
  var m = null;
  try { m = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { /* none yet */ }
  this.map = m && typeof m === 'object' && !Array.isArray(m) ? m : {};
  return this.map;
};
Stamps.prototype.all = function() { return this.load(); };
Stamps.prototype.of = function(dir) { return this.load()[dir] || 0; };
/* dirs changed now; the oldest go when there are more than STAMPS_MAX */
Stamps.prototype.touch = function(dirs, now) {
  var m = this.load(), t = now || Date.now();
  withParents(dirs).forEach(function(d){ m[d] = t; });
  var keys = Object.keys(m);
  if (keys.length > STAMPS_MAX) {
    keys.sort(function(a, b){ return m[a] - m[b]; }).slice(0, keys.length - STAMPS_MAX).forEach(function(k){ delete m[k]; });
  }
  try {
    fs.writeFileSync(this.file + '.neu', JSON.stringify(m));
    fs.renameSync(this.file + '.neu', this.file);
  } catch (e) { /* data folder not writable: the stamps still hold until the restart */ }
  return t;
};

module.exports = {folderCover: folderCover, hidingCover: hidingCover, coverTarget: coverTarget, withParents: withParents, clearVolumio: clearVolumio,
                  Stamps: Stamps, VOLUMIO_COVERS: VOLUMIO_COVERS, MPD_COVERS: MPD_COVERS};
