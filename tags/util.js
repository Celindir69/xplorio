/* Small helpers used by many modules of the tag service (before: a copy in each). Node 8, ES5 only. */
var fs = require('fs');
var path = require('path');

function lstat(p) { try { return fs.lstatSync(p); } catch (e) { return null; } }
function exists(p) { try { fs.lstatSync(p); return true; } catch (e) { return false; } }   /* also a broken link */
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } }
/* names in a folder, sorted; [] if it cannot be read */
function children(p) { try { return fs.readdirSync(p).sort(); } catch (e) { return []; } }

/* mkdir -p (Node 8 has no {recursive: true}). strict: throws when a part cannot be made and is no folder */
function mkdirs(dir, strict) {
  var parts = path.resolve(dir).split(path.sep), cur = '';
  parts.forEach(function(p, i){
    cur = i ? path.join(cur, p) : (p || path.sep);
    try { fs.mkdirSync(cur); } catch (e) { if (strict && !isDir(cur)) throw e; }
  });
}
/* rm -rf; links are removed, never followed */
function rmrf(p) {
  var st = lstat(p);
  if (!st) return;
  if (st.isDirectory()) { children(p).forEach(function(c){ rmrf(path.join(p, c)); }); fs.rmdirSync(p); }
  else fs.unlinkSync(p);
}

/* a value in an MPD command: "…" with \ and " escaped */
function mpdQuote(s) { return '"' + String(s).replace(/[\\"]/g, '\\$&') + '"'; }
/* decodeURIComponent that gives the text back unchanged instead of throwing */
function decode(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }

module.exports = {lstat: lstat, exists: exists, isDir: isDir, children: children, mkdirs: mkdirs, rmrf: rmrf,
  mpdQuote: mpdQuote, decode: decode};
