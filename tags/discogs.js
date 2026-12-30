/* The Discogs style tree as the audio analysis knows it (Essentia's genre_discogs400: 15 top categories, 400 styles,
   "Electronic---Trip Hop"). Used to find Discogs styles per track for the Mood Mix: from the audio analysis and from
   Last.fm tags of the same name. Node 8, ES5 only. */
var genreKey = require('./genres.js').genreKey;

var TREE = {
  "Blues": ["Boogie Woogie", "Chicago Blues", "Country Blues", "Delta Blues", "Electric Blues", "Harmonica Blues", "Jump Blues", "Louisiana Blues", "Modern Electric Blues", "Piano Blues", "Rhythm & Blues", "Texas Blues"],
  "Brass & Military": ["Brass Band", "Marches", "Military"],
  "Children's": ["Educational", "Nursery Rhymes", "Story"],
  "Classical": ["Baroque", "Choral", "Classical", "Contemporary", "Impressionist", "Medieval", "Modern", "Neo-Classical", "Neo-Romantic", "Opera", "Post-Modern", "Renaissance", "Romantic"],
  "Electronic": ["Abstract", "Acid", "Acid House", "Acid Jazz", "Ambient", "Bassline", "Beatdown", "Berlin-School", "Big Beat", "Bleep", "Breakbeat", "Breakcore", "Breaks", "Broken Beat", "Chillwave", "Chiptune", "Dance-pop", "Dark Ambient", "Darkwave", "Deep House", "Deep Techno", "Disco", "Disco Polo", "Donk", "Downtempo", "Drone", "Drum n Bass", "Dub", "Dub Techno", "Dubstep", "Dungeon Synth", "EBM", "Electro", "Electro House", "Electroclash", "Euro House", "Euro-Disco", "Eurobeat", "Eurodance", "Experimental", "Freestyle", "Future Jazz", "Gabber", "Garage House", "Ghetto", "Ghetto House", "Glitch", "Goa Trance", "Grime", "Halftime", "Hands Up", "Happy Hardcore", "Hard House", "Hard Techno", "Hard Trance", "Hardcore", "Hardstyle", "Hi NRG", "Hip Hop", "Hip-House", "House", "IDM", "Illbient", "Industrial", "Italo House", "Italo-Disco", "Italodance", "Jazzdance", "Juke", "Jumpstyle", "Jungle", "Latin", "Leftfield", "Makina", "Minimal", "Minimal Techno", "Modern Classical", "Musique Concrète", "Neofolk", "New Age", "New Beat", "New Wave", "Noise", "Nu-Disco", "Power Electronics", "Progressive Breaks", "Progressive House", "Progressive Trance", "Psy-Trance", "Rhythmic Noise", "Schranz", "Sound Collage", "Speed Garage", "Speedcore", "Synth-pop", "Synthwave", "Tech House", "Tech Trance", "Techno", "Trance", "Tribal", "Tribal House", "Trip Hop", "Tropical House", "UK Garage", "Vaporwave"],
  "Folk, World, & Country": ["African", "Bluegrass", "Cajun", "Canzone Napoletana", "Catalan Music", "Celtic", "Country", "Fado", "Flamenco", "Folk", "Gospel", "Highlife", "Hillbilly", "Hindustani", "Honky Tonk", "Indian Classical", "Laïkó", "Nordic", "Pacific", "Polka", "Raï", "Romani", "Soukous", "Séga", "Volksmusik", "Zouk", "Éntekhno"],
  "Funk / Soul": ["Afrobeat", "Boogie", "Contemporary R&B", "Disco", "Free Funk", "Funk", "Gospel", "Neo Soul", "New Jack Swing", "P.Funk", "Psychedelic", "Rhythm & Blues", "Soul", "Swingbeat", "UK Street Soul"],
  "Hip Hop": ["Bass Music", "Boom Bap", "Bounce", "Britcore", "Cloud Rap", "Conscious", "Crunk", "Cut-up/DJ", "DJ Battle Tool", "Electro", "G-Funk", "Gangsta", "Grime", "Hardcore Hip-Hop", "Horrorcore", "Instrumental", "Jazzy Hip-Hop", "Miami Bass", "Pop Rap", "Ragga HipHop", "RnB/Swing", "Screw", "Thug Rap", "Trap", "Trip Hop", "Turntablism"],
  "Jazz": ["Afro-Cuban Jazz", "Afrobeat", "Avant-garde Jazz", "Big Band", "Bop", "Bossa Nova", "Contemporary Jazz", "Cool Jazz", "Dixieland", "Easy Listening", "Free Improvisation", "Free Jazz", "Fusion", "Gypsy Jazz", "Hard Bop", "Jazz-Funk", "Jazz-Rock", "Latin Jazz", "Modal", "Post Bop", "Ragtime", "Smooth Jazz", "Soul-Jazz", "Space-Age", "Swing"],
  "Latin": ["Afro-Cuban", "Baião", "Batucada", "Beguine", "Bolero", "Boogaloo", "Bossanova", "Cha-Cha", "Charanga", "Compas", "Cubano", "Cumbia", "Descarga", "Forró", "Guaguancó", "Guajira", "Guaracha", "MPB", "Mambo", "Mariachi", "Merengue", "Norteño", "Nueva Cancion", "Pachanga", "Porro", "Ranchera", "Reggaeton", "Rumba", "Salsa", "Samba", "Son", "Son Montuno", "Tango", "Tejano", "Vallenato"],
  "Non-Music": ["Audiobook", "Comedy", "Dialogue", "Education", "Field Recording", "Interview", "Monolog", "Poetry", "Political", "Promotional", "Radioplay", "Religious", "Spoken Word"],
  "Pop": ["Ballad", "Bollywood", "Bubblegum", "Chanson", "City Pop", "Europop", "Indie Pop", "J-pop", "K-pop", "Kayōkyoku", "Light Music", "Music Hall", "Novelty", "Parody", "Schlager", "Vocal"],
  "Reggae": ["Calypso", "Dancehall", "Dub", "Lovers Rock", "Ragga", "Reggae", "Reggae-Pop", "Rocksteady", "Roots Reggae", "Ska", "Soca"],
  "Rock": ["AOR", "Acid Rock", "Acoustic", "Alternative Rock", "Arena Rock", "Art Rock", "Atmospheric Black Metal", "Avantgarde", "Beat", "Black Metal", "Blues Rock", "Brit Pop", "Classic Rock", "Coldwave", "Country Rock", "Crust", "Death Metal", "Deathcore", "Deathrock", "Depressive Black Metal", "Doo Wop", "Doom Metal", "Dream Pop", "Emo", "Ethereal", "Experimental", "Folk Metal", "Folk Rock", "Funeral Doom Metal", "Funk Metal", "Garage Rock", "Glam", "Goregrind", "Goth Rock", "Gothic Metal", "Grindcore", "Grunge", "Hard Rock", "Hardcore", "Heavy Metal", "Indie Rock", "Industrial", "Krautrock", "Lo-Fi", "Lounge", "Math Rock", "Melodic Death Metal", "Melodic Hardcore", "Metalcore", "Mod", "Neofolk", "New Wave", "No Wave", "Noise", "Noisecore", "Nu Metal", "Oi", "Parody", "Pop Punk", "Pop Rock", "Pornogrind", "Post Rock", "Post-Hardcore", "Post-Metal", "Post-Punk", "Power Metal", "Power Pop", "Power Violence", "Prog Rock", "Progressive Metal", "Psychedelic Rock", "Psychobilly", "Pub Rock", "Punk", "Rock & Roll", "Rockabilly", "Shoegaze", "Ska", "Sludge Metal", "Soft Rock", "Southern Rock", "Space Rock", "Speed Metal", "Stoner Rock", "Surf", "Symphonic Rock", "Technical Death Metal", "Thrash", "Twist", "Viking Metal", "Yé-Yé"],
  "Stage & Screen": ["Musical", "Score", "Soundtrack", "Theme"]
};

var AUDIO_MIN = 0.15;          /* audio analysis: a style counts from this probability */
var TAG_MIN = 0.25;            /* Last.fm: a style tag counts from this share of the strongest tag of the track */
var MAX = 4;                   /* styles per track at most */

var NAMES = [], BY_KEY = {};   /* style names (once, "Trip Hop" is in Electronic and Hip Hop), key -> name */
Object.keys(TREE).forEach(function(top){
  TREE[top].forEach(function(s){ var k = genreKey(s); if (!BY_KEY[k]) { BY_KEY[k] = s; NAMES.push(s); } });
});

/* audio analysis styles [["Electronic---Trip Hop", 0.41], …] -> ["Trip Hop", …], strongest first */
function fromAudio(styles) {
  var out = [];
  (styles || []).filter(Array.isArray).sort(function(a, b){ return (b[1] || 0) - (a[1] || 0); }).forEach(function(x){
    var s = String(x && x[0] || '').split('---')[1], n = s && BY_KEY[genreKey(s)];
    if (n && (x[1] || 0) >= AUDIO_MIN && out.indexOf(n) < 0 && out.length < MAX) out.push(n);
  });
  return out;
}

/* Last.fm tags of a track [["krautrock", 80], …] -> Discogs styles of the same name ("Krautrock") */
function fromTags(tags) {
  var max = 0, out = [];
  (tags || []).forEach(function(t){ if (t && t[1] > max) max = t[1]; });
  if (!max) return out;
  tags.filter(Array.isArray).sort(function(a, b){ return b[1] - a[1]; }).forEach(function(t){
    var n = BY_KEY[genreKey(t[0])];
    if (n && t[1] / max >= TAG_MIN && out.indexOf(n) < 0 && out.length < MAX) out.push(n);
  });
  return out;
}

/* both lists into one, without doubles */
function union(a, b) {
  var out = (a || []).slice();
  (b || []).forEach(function(x){ if (out.indexOf(x) < 0 && out.length < MAX + 2) out.push(x); });
  return out;
}

module.exports = {TREE: TREE, NAMES: NAMES, fromAudio: fromAudio, fromTags: fromTags, union: union, byKey: function(s){ return BY_KEY[genreKey(s)] || null; }};
