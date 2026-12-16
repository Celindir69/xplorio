#!/usr/bin/env node
/* Xplorio Art for Apple TV: builds tvos/XplorioArt/ArtKit.json from the web version, so both draw the same worlds.
   - the shaders of web/js/art.js (WebGL, GLSL ES 1.0) -> Metal (MSL) through glslang (GLSL -> SPIR-V) and
     SPIRV-Cross (SPIR-V -> MSL). One program per world, landscapes one per scene, Album Art with all ten styles.
   - tvos/worlds/*.glsl: worlds only the Apple TV has (more than a Raspberry Pi can draw), compiled the same way
   - web/js/artcore.js as it is (the app runs it in JavaScriptCore: palette, character, choice of the world, lyrics …)
   Needs glslangValidator and spirv-cross (Mac: brew install glslang spirv-cross; Ubuntu: apt install glslang-tools spirv-cross).
   Usage: node tvos/tools/artkit.js [art.js] [artcore.js] [lang/de.js]   (default: the files of this repository)

   What changes on the way (nothing in the look of a world):
   - uniforms go into one block (ArtU, std140), its layout is fixed here and in tvos/XplorioArt/Renderer.swift (Uniforms)
   - gl_FragCoord keeps its WebGL meaning (origin bottom left), Metal counts from the top
   - uQ (quality): 1 = one more octave of noise in fbm3/fbm4 (finer detail at 4K), 0 = exactly the web version */
'use strict';
var fs = require('fs'), path = require('path'), vm = require('vm'), os = require('os'), cp = require('child_process');

var ROOT = path.resolve(__dirname, '..', '..');
var ART = process.argv[2] || path.join(ROOT, 'web/js/art.js');
var CORE = process.argv[3] || path.join(ROOT, 'web/js/artcore.js');
var LANG = process.argv[4] || path.join(ROOT, 'web/lang/de.js');
var OUT = path.join(ROOT, 'tvos/XplorioArt/ArtKit.json');

/* ---------- the shader sources, read from art.js without running the page ---------- */
var src = fs.readFileSync(ART, 'utf8');
function slice(startMark, endMark) {
  var a = src.indexOf(startMark);
  if (a < 0) throw new Error('not found in art.js: ' + startMark);
  var b = src.indexOf(endMark, a);
  if (b < 0) throw new Error('end not found in art.js after: ' + startMark);
  return src.slice(a, b + endMark.length);
}
var box = {};
vm.runInNewContext(slice('var FS_HEAD = [', "].join('\\n');") + '\n' + slice('var FS = {', '\n  };\n') +
  '\n' + slice('var SCENES = [', '];') + '\n' + slice('var ALB_FN = [', '];') + '\n' + slice('var SWIPE_SEQ = [', '];') +
  '\nthis.FS_HEAD = FS_HEAD; this.FS = FS; this.SCENES = SCENES; this.ALB_FN = ALB_FN; this.SWIPE_SEQ = SWIPE_SEQ;', box);

/* ---------- uniforms: one block, the order and types must match Renderer.swift ---------- */
var BLOCK = [
  'layout(std140, set = 0, binding = 0) uniform ArtU {',
  '  vec4 uA; vec4 uK; vec4 uG; vec4 uSt;',
  '  vec4 uDrop[6];',
  '  vec3 uAu[3];',
  '  vec3 uC0; float uT;',
  '  vec3 uC1; float uFade;',
  '  vec3 uC2; float uCov;',
  '  vec3 uC3; float uCovMix;',
  '  vec2 uRes; vec2 uSeed;',
  '  float uLay; float uPulse; float uWind; float uProg;',
  '  float uQ; float uTx; float uTz; float uFlip;',
  '};',
  'layout(set = 0, binding = 1) uniform sampler2D uCovA;',
  'layout(set = 0, binding = 2) uniform sampler2D uCovB;',
  'layout(set = 0, binding = 3) uniform sampler2D uHist;',
  /* worlds in several passes (tvos/worlds): what an earlier pass of the same frame drew */
  'layout(set = 0, binding = 4) uniform sampler2D uTerr;',
  'layout(set = 0, binding = 5) uniform sampler2D uCld;'
].join('\n');
/* expected byte offsets in the block (std140): checked against SPIRV-Cross' reflection below */
var OFFSETS = {uA: 0, uK: 16, uG: 32, uSt: 48, uDrop: 64, uAu: 160, uC0: 208, uT: 220, uC1: 224, uFade: 236, uC2: 240, uCov: 252,
  uC3: 256, uCovMix: 268, uRes: 272, uSeed: 280, uLay: 288, uPulse: 292, uWind: 296, uProg: 300, uQ: 304,
  uTx: 308, uTz: 312, uFlip: 316};
var BLOCK_SIZE = 320;
var KNOWN = Object.keys(OFFSETS).concat(['uCovA', 'uCovB', 'uHist', 'uTerr', 'uCld']);

/* words that are reserved in GLSL 4.50 (or Metal) but were free in GLSL ES 1.0 */
var RESERVED = ['patch', 'sample', 'subroutine', 'buffer', 'shared', 'coherent', 'volatile', 'restrict', 'readonly', 'writeonly',
  'resource', 'noperspective', 'centroid', 'smooth', 'flat', 'common', 'partition', 'active', 'filter', 'input', 'output',
  'precise', 'invariant', 'superp', 'texture', 'device', 'constant', 'thread', 'kernel', 'vertex', 'fragment', 'half', 'ref'];

function quality(head) {
  /* uQ: one more octave (the uniform branch costs nothing measurable, every pixel takes the same way) */
  var f3 = 'float fbm3(vec2 p){float v=.5*noise(p);p=R*p;v+=.25*noise(p);p=R*p;v+=.125*noise(p);return v/.875;}';
  var f4 = 'float fbm4(vec2 p){float v=.5*noise(p);p=R*p;v+=.25*noise(p);p=R*p;v+=.125*noise(p);p=R*p;v+=.0625*noise(p);return v/.9375;}';
  if (head.indexOf(f3) < 0 || head.indexOf(f4) < 0) { console.warn('artkit: fbm3/fbm4 changed in art.js, quality "fine" has no effect'); return head; }
  return head.replace(f3, 'float fbm3(vec2 p){float v=.5*noise(p);p=R*p;v+=.25*noise(p);p=R*p;v+=.125*noise(p);' +
      'if(uQ<.5)return v/.875;p=R*p;v+=.0625*noise(p);return v/.9375;}')
    .replace(f4, 'float fbm4(vec2 p){float v=.5*noise(p);p=R*p;v+=.25*noise(p);p=R*p;v+=.125*noise(p);p=R*p;v+=.0625*noise(p);' +
      'if(uQ<.5)return v/.9375;p=R*p;v+=.03125*noise(p);return v/.96875;}');
}

/* Album Art: the web version compiles two styles per program (old graphics chips); the Apple TV takes all of them */
function albumAll(body) {
  var a = body.indexOf('vec3 paint(float s,vec2 st){');
  var b = body.indexOf('\n}\n', a);
  if (a < 0 || b < 0) throw new Error('album: paint() not found');
  var fn = 'vec3 paint(float s,vec2 st){\n' + box.ALB_FN.map(function(n, k){
    return ' if(s<' + k + '.5)return ' + n + '(st);';
  }).join('\n') + '\n return cov(st);\n}';
  return body.slice(0, a) + fn + body.slice(b + 2);
}

function glsl(world, scene, own) {
  var body = own || box.FS[world];
  if (world === 'album') body = albumAll(body);
  var code = quality(box.FS_HEAD) + '\n' + body;
  /* uniforms of the web version: all must be known here, they come from the block */
  var seen = [];
  code = code.replace(/uniform\s+(\w+)\s+([^;]+);/g, function(m, type, names){
    names.split(',').forEach(function(n){ n = n.replace(/\[.*\]/, '').trim(); if (n) seen.push(n); });
    return '';
  });
  var unknown = seen.filter(function(n){ return KNOWN.indexOf(n) < 0; });
  if (unknown.length) throw new Error(world + ': new uniform(s) ' + unknown.join(', ') + ' - add them to the block here and in Renderer.swift');
  code = code.replace(/#ifdef GL_FRAGMENT_PRECISION_HIGH[\s\S]*?#endif\n?/, '')
    .replace(/precision\s+\w+\s+float;/g, '')
    .replace(/\bgl_FragCoord\b/g, 'xFC').replace(/\bgl_FragColor\b/g, 'xCol')
    .replace(/\btexture2D\s*\(/g, 'TEX2D(')
    .replace(/\bvoid\s+main\s*\(\s*\)/g, 'void artMain()');   /* g: one per pass, #if picks one */
  RESERVED.forEach(function(w){ code = code.replace(new RegExp('\\b' + w + '\\b', 'g'), w + '_'); });
  code = code.replace(/\bTEX2D\(/g, 'texture(');
  return ['#version 450', '#define SCENE ' + Math.max(0, box.SCENES.indexOf(scene || 'plain')), BLOCK,
    'layout(location = 0) out vec4 xOut;', 'vec4 xFC; vec4 xCol;', code,
    'void main(){ xFC = vec4(gl_FragCoord.x, uRes.y - gl_FragCoord.y, gl_FragCoord.z, gl_FragCoord.w); xCol = vec4(0.0); artMain(); xOut = xCol; }', ''].join('\n');
}

/* ---------- compile ---------- */
var tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'artkit-'));
function run(cmd, args) {
  var r = cp.spawnSync(cmd, args, {encoding: 'utf8'});
  if (r.error) throw new Error(cmd + ': ' + r.error.message + ' (installed? see the head of this file)');
  if (r.status !== 0) throw new Error(cmd + ' failed:\n' + (r.stdout || '') + (r.stderr || ''));
  return r.stdout;
}
function compile(key, world, scene, own) {
  var g = path.join(tmp, key + '.frag'), spv = path.join(tmp, key + '.spv'), msl = path.join(tmp, key + '.metal');
  fs.writeFileSync(g, glsl(world, scene, own));
  try { run('glslangValidator', ['-V', '-S', 'frag', '-o', spv, g]); }
  catch (e) { throw new Error(key + ': ' + e.message + '\n(source in ' + g + ')'); }
  run('spirv-cross', [spv, '--msl', '--msl-version', '20100', '--msl-ios', '--msl-decoration-binding',
    '--rename-entry-point', 'main', 'artFragment', 'frag', '--output', msl]);
  var refl = JSON.parse(run('spirv-cross', [spv, '--reflect']));
  /* the block's layout as the compiler sees it */
  (refl.ubos || []).forEach(function(u){
    var t = refl.types[u.type];
    if (u.block_size !== BLOCK_SIZE) throw new Error(key + ': block size ' + u.block_size + ', expected ' + BLOCK_SIZE);
    t.members.forEach(function(m){
      if (OFFSETS.hasOwnProperty(m.name) && OFFSETS[m.name] !== m.offset) throw new Error(key + ': ' + m.name + ' at ' + m.offset + ', expected ' + OFFSETS[m.name]);
    });
  });
  var tex = (refl.textures || []).map(function(t){ return t.name; });
  return {world: world, scene: scene || '', msl: fs.readFileSync(msl, 'utf8'), textures: tex};
}

var programs = {}, n = 0;
Object.keys(box.FS).forEach(function(world){
  var scenes = world === 'landscape' ? box.SCENES : [''];
  scenes.forEach(function(scene){
    var key = world + (scene ? '.' + scene : '');
    programs[key] = compile(key, world, scene);
    n++;
  });
});

/* worlds of the Apple TV only: tvos/worlds/<id>.glsl, written like the worlds in art.js (same FS_HEAD, same uniforms);
   the first comment line names them: name: Landschaft 3D */
var TVW = path.join(ROOT, 'tvos/worlds'), tvWorlds = [], tvNames = {};
(fs.existsSync(TVW) ? fs.readdirSync(TVW) : []).filter(function(f){ return /\.glsl$/.test(f); }).sort().forEach(function(f){
  var id = f.replace(/\.glsl$/, ''), body = fs.readFileSync(path.join(TVW, f), 'utf8');
  if (box.FS[id]) throw new Error('tvos/worlds/' + f + ': the web version has a world with this name');
  programs[id] = compile(id, id, '', body);
  /* several passes: '#if PASS==1' (a 2048 x 2048 tile of 32-bit floats, drawn in rows as the camera moves on) and
     'PASS==2' (half the picture's size, 16-bit floats); the picture (PASS 0) reads them as uTerr and uCld */
  /* layers drawn column by column into a ring (gebirge.glsl): 'ring: speed=.. foc=.. depth=a,b,c' in the header */
  var rm = /ring:\s*speed=([\d.]+)\s+foc=([\d.]+)\s+depth=([\d.,]+)/.exec(body);
  if (rm) {
    var k1 = id + '#1';
    programs[k1] = compile(k1, id, '', '#define PASS 1\n' + body);
    programs[k1].target = 'ring8'; n++;
    programs[id].passes = [k1];
    programs[id].ring = {speed: +rm[1], foc: +rm[2], depth: rm[3].split(',').map(Number)};
  } else if (/#(el)?if\s+PASS\s*==\s*1/.test(body)) {
    var passes = [];
    [[1, 'tile32'], [2, 'half16']].forEach(function(pt){
      if (pt[0] === 2 && !/#(el)?if\s+PASS\s*==\s*2/.test(body)) return;
      var k = id + '#' + pt[0];
      programs[k] = compile(k, id, '', '#define PASS ' + pt[0] + '\n' + body);
      programs[k].target = pt[1];
      passes.push(k); n++;
    });
    programs[id].passes = passes;
  }
  tvWorlds.push(id); n++;
  var m = /name:\s*([^\n*]+)/.exec(body);
  tvNames['w.' + id] = m ? m[1].trim() : id;
});

/* names of the worlds and scenes for the remote's swipe (the German texts of the page "Art") */
var names = {};
try {
  fs.readFileSync(LANG, 'utf8').replace(/'art\.(w|sc)\.([a-z]+)':\s*'([^']*)'/g, function(m, kind, id, text){ names[kind + '.' + id] = text; return m; });
} catch (e) { console.warn('artkit: no names (' + e.message + ')'); }
Object.keys(tvNames).forEach(function(k){ names[k] = tvNames[k]; });

function git(args) { try { return cp.execFileSync('git', args, {cwd: ROOT, encoding: 'utf8'}).trim(); } catch (e) { return ''; } }
var rel = path.relative(ROOT, ART);
var kit = {
  made: 'tvos/tools/artkit.js',
  from: process.env.ARTKIT_FROM || (rel.indexOf('..') === 0 ? '' : git(['log', '-1', '--format=%h %cs', '--', rel])),
  worlds: Object.keys(box.FS),
  scenes: box.SCENES,
  swipe: box.SWIPE_SEQ,
  tvWorlds: tvWorlds,
  names: names,
  programs: programs,
  artcore: fs.readFileSync(CORE, 'utf8')
};
fs.writeFileSync(OUT, JSON.stringify(kit, null, 1) + '\n');
fs.rmSync(tmp, {recursive: true, force: true});
console.log('artkit: ' + n + ' programs, ' + kit.worlds.length + ' worlds + ' + tvWorlds.length + ' Apple TV only -> ' + path.relative(ROOT, OUT));
