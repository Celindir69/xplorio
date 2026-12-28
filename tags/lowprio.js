/* Background work (audio analysis, ReplayGain) with low priority, so playback keeps the processor and the disk first.
   wrap(bin, args) -> [program, args] to spawn:
     Mac:   taskpolicy -b nice -n 15 <bin> …  (background class: on Apple chips only the efficiency cores, reading and
            writing throttled; taskpolicy is part of macOS since 10.9, left out where it is missing)
     Linux: nice -n 15 ionice -c3 <bin> …      (ionice -c3: the disk only when nobody else needs it; left out where missing)
     Windows: <bin> … unchanged (no nice); after the start lower(pid) sets "below normal" instead, and higher(pid)
            puts MPD itself to "above normal".
   env (tests): {platform, exists(file)}. Node 8, ES5 only. */
var fs = require('fs'), os = require('os');

var TASKPOLICY = '/usr/sbin/taskpolicy';
var IONICE = ['/usr/bin/ionice', '/bin/ionice'];

function wrap(bin, args, env) {
  env = env || {};
  var platform = env.platform || process.platform, exists = env.exists || fs.existsSync;
  args = args || [];
  if (platform === 'win32') return [bin, args];
  var nice = ['-n', '15'];
  if (platform === 'darwin') {
    return exists(TASKPOLICY) ? [TASKPOLICY, ['-b', 'nice'].concat(nice, [bin], args)] : ['nice', nice.concat([bin], args)];
  }
  var io = IONICE.filter(function(f){ return exists(f); })[0];
  return ['nice', nice.concat(io ? [io, '-c3', bin] : [bin], args)];
}

/* Windows: a started process to "below normal" (Node 10.10 and later; older Node: nothing happens) -> true if set */
function lower(pid, env) {
  env = env || {};
  var platform = env.platform || process.platform, setp = env.setPriority || os.setPriority;
  if (platform !== 'win32' || !pid || typeof setp !== 'function') return false;
  var below = (os.constants && os.constants.priority && os.constants.priority.PRIORITY_BELOW_NORMAL) || 10;
  try { setp(pid, below); return true; } catch (e) { return false; }
}

/* Windows: MPD to "above normal" after the tag service started it again (the start script does the same) -> true if set */
function higher(pid, env) {
  env = env || {};
  var platform = env.platform || process.platform, setp = env.setPriority || os.setPriority;
  if (platform !== 'win32' || !pid || typeof setp !== 'function') return false;
  var above = (os.constants && os.constants.priority && os.constants.priority.PRIORITY_ABOVE_NORMAL) || -7;
  try { setp(pid, above); return true; } catch (e) { return false; }
}

/* background work waits while music plays: opts.hold(cb(busy)) (tag-service.js: MPD's state is "play") is asked before
   each file; busy -> asked again after opts.holdMs (default 1 minute). Without opts.hold go() runs at once. On an old Mac
   a decoder running next to playback caused dropouts (MPD's output thread has no real-time priority there) */
function whenIdle(opts, go) {
  if (!opts || typeof opts.hold !== 'function') return go();
  opts.hold(function(busy){
    if (!busy) return go();
    var t = setTimeout(function(){ whenIdle(opts, go); }, opts.holdMs || 60000);
    if (t && t.unref) t.unref();
  });
}

module.exports = {wrap: wrap, lower: lower, higher: higher, whenIdle: whenIdle};
