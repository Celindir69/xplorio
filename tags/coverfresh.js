/* New covers show at once in the player: after a cover was embedded, saved into the folder, removed or undone.
   - Volumio keeps every cover it served once in /data/albumart (folder/<path>/extralarge.jpeg: copy of the image file in
     the folder; metadata/<path>/metadata.jpeg: embedded image read with exiftool) and never looks at the folder again.
     clearVolumio deletes these copies for the changed folders; Volumio reads the new image on the next request.
   - Browsers keep a cover under the same address (Volumio sends no usable max-age). Stamps: time of the last cover change per
     folder (cover-stamps.json in the data folder); the interface adds it to the cover address as v=…, so the address changes.
   - the player picks an image file in the folder before the embedded cover: folderCover names that file (Volumio's order),
     so the editor replaces it instead of writing a folder.jpg the player does not look at. */
var fs = require('fs'), path = require('path');

/* Volumio's albumart plugin (albumart.js): these names first, in this order, then any other jpg/png of the folder */
var VOLUMIO_COVERS = ['coverart.jpg', 'albumart.jpg', 'coverart.png', 'albumart.png',
  'cover.JPG', 'Cover.JPG', 'folder.JPG', 'Folder.JPG', 'cover.PNG', 'Cover.PNG', 'folder.PNG', 'Folder.PNG',
  'cover.jpg', 'Cover.jpg', 'folder.jpg', 'Folder.jpg', 'cover.png', 'Cover.png', 'folder.png', 'Folder.png'];
var IMG_RE = /\.(jpe?g|png)$/i;

/* names: the folder's file names -> the image file the player shows instead of the embedded cover, or null */
function folderCover(names) {
  names = (names || []).filter(function(n){ return n.charAt(0) !== '.'; });
  var have = Object.create(null);
  names.forEach(function(n){ have[n] = true; });
  for (var i = 0; i < VOLUMIO_COVERS.length; i++) if (have[VOLUMIO_COVERS[i]]) return VOLUMIO_COVERS[i];
  /* case-insensitive file systems (Mac, Windows, exFAT): "COVER.jpg" is found under "cover.jpg" */
  var lower = names.map(function(n){ return n.toLowerCase(); });
  for (var k = 0; k < VOLUMIO_COVERS.length; k++) {
    var at = lower.indexOf(VOLUMIO_COVERS[k].toLowerCase());
    if (at >= 0) return names[at];
  }
  return names.filter(function(n){ return IMG_RE.test(n); })[0] || null;
}

/* the file a new folder image is written to: the named cover image the player picks (cover.jpg before folder.jpg), if it
   is a JPEG; else folder.jpg, which comes before any other image (back.jpg stays as it is) */
function coverTarget(names) {
  var c = folderCover(names);
  var named = c && VOLUMIO_COVERS.some(function(v){ return v.toLowerCase() === c.toLowerCase(); });
  return named && /\.jpe?g$/i.test(c) ? c : 'folder.jpg';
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

module.exports = {folderCover: folderCover, coverTarget: coverTarget, withParents: withParents, clearVolumio: clearVolumio,
                  Stamps: Stamps, VOLUMIO_COVERS: VOLUMIO_COVERS};
