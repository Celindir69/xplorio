/* Mood Mix from a description ("ruhiger Jazz für abends", "upbeat 80s for the car"): a word list in German and English
   turns the text into the criteria of the Mood Mix (moodmix.parse), the mix itself is built as usual. Runs on the player,
   without a language model and without internet. Genres and styles come from the library itself (vocab), so a genre the
   library does not have is reported instead of giving an empty mix. Node 8, ES5 only. */

var discogs = require('./discogs.js');

var MAX_MOODS = 3;
var MIN_PER_TRACK = 4.5;            /* "one hour" -> about this many minutes per track */
var BPM_TOL = 8;                    /* "120 bpm" -> 112–128 */
var BPM_SLOW = 95, BPM_FAST = 120;  /* "langsam" / "schnell", only when the audio analysis has tempo data */

/* lowercase, without accents (düster = duster = duester), ß = ss, hyphen and slash = space; & stays (r&b, drum & bass) */
function norm(s) {
  s = String(s || '').toLowerCase().replace(/ß/g, 'ss');
  if (s.normalize) s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  /* "vertraeumt" typed without umlauts = "verträumt"; applied to the text and the word list alike */
  return s.replace(/[^a-z0-9&]+/g, ' ').replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u').trim();
}
function tokens(s) { var n = norm(s); return n ? n.split(' ') : []; }
/* the words of the text: normalized (tk) and as written (orig, for "not understood: Paris") */
function words(s) {
  var tk = [], orig = [];
  String(s || '').split(/[^0-9A-Za-z&\u00c0-\u024f\u1e00-\u1eff]+/).forEach(function(w){
    tokens(w).forEach(function(t){ tk.push(t); orig.push(w); });
  });
  return {tk: tk, orig: orig};
}

/* ---------- word list ---------- */
/* w: words or phrases; a trailing * matches every ending (ruhig* = ruhig, ruhiger, ruhigen …).
   m: moods, e: energy range, sit: a situation ("für abends"), counts only when the text names no mood or energy itself,
   bpm: 'slow' | 'fast', d: discovery 0 (favorites) … 1 (hidden gems), hi/lo: energy word that "nicht zu …" turns around */
var WORDS = [
  /* language of the vocals (moodtags.js langOf, the file's LANGUAGE tag): "deutsche Titel", "keine deutschen Lieder".
     English: tracks without a recognised other language */
  {w: ['deutsch', 'deutsche', 'deutschen', 'deutscher', 'deutsches', 'deutschsprachig*', 'auf deutsch', 'german', 'in german', 'german language'], lang: 'de'},
  {w: ['englisch', 'englische', 'englischen', 'englischer', 'englisches', 'englischsprachig*', 'auf englisch', 'english', 'in english'], lang: 'en'},
  {w: ['franzosisch*', 'franzosischsprachig*', 'auf franzosisch', 'french', 'in french', 'francais', 'francaise', 'en francais'], lang: 'fr'},
  {w: ['italienisch*', 'auf italienisch', 'italian', 'in italian', 'italiano', 'italiana', 'italiane', 'italiani'], lang: 'it'},
  {w: ['spanisch*', 'spanischsprachig*', 'auf spanisch', 'spanish', 'in spanish', 'espanol', 'espanola', 'en espanol'], lang: 'es'},
  {w: ['niederlandisch*', 'hollandisch*', 'dutch', 'nederlands', 'nederlandstalig*'], lang: 'nl'},
  {w: ['portugiesisch*', 'portuguese', 'portugues', 'em portugues'], lang: 'pt'},
  /* moods */
  {w: ['entspann*', 'relax*', 'chill*', 'gemutlich*', 'locker*', 'lassig*', 'mellow', 'laid back', 'easy listening', 'zum runterkommen', 'entschleunig*', 'gelassen*', 'sorglos*', 'easygoing', 'easy going', 'lazy', 'faulenz*', 'unwind*', 'languid', 'soothing', 'wohlig*', 'abschalten', 'abhangen', 'nichtstun', 'ohne eile', 'kick back', 'wind down', 'winding down', 'runterfahren', 'stressfrei*', 'stress free', 'warm*', 'gemutlichkeit', 'entspannung'], m: ['relaxed']},
  {w: ['ruhig*', 'friedlich*', 'beruhig*', 'besanftig*', 'calm', 'peaceful', 'tranquil', 'serene', 'stille', 'in aller ruhe', 'besonnen*', 'ausgeglichen*', 'harmonisch*', 'reassuring', 'consoling', 'trostend*', 'beschaulich*', 'idyll*', 'pastoral*', 'placid', 'calm*', 'peacefulness', 'gedampft*', 'himmlisch*', 'heavenly', 'geborgen*'], m: ['relaxed', 'calm'], e: [1, 2], lo: true},
  {w: ['vertraumt*', 'traumerisch*', 'traumhaft*', 'schwebend*', 'spharisch*', 'dreamy', 'ethereal', 'hypnoti*', 'magisch*', 'magical', 'verzaubert*', 'bezaubernd*', 'marchenhaft*', 'fantasy', 'fantastical', 'surreal*', 'schwerelos*', 'weightless', 'floating', 'spacey', 'spacig*', 'airy', 'luftig*', 'schimmernd*', 'shimmering', 'trippy', 'zum traumen', 'tagtraum*', 'daydream*', 'whimsical', 'wonder', 'staunen', 'transzendent*', 'transcendent', 'entruckt*', 'zauberhaft*', 'transporting', 'flirrend*', 'wabernd*', 'verhallt*', 'rauschhaft*', 'berauschend*', 'intoxicating', 'blissful', 'gluckselig*'], m: ['dreamy']},
  {w: ['aufbauend*', 'motivier*', 'beschwingt*', 'optimistisch*', 'hoffnungsvoll*', 'euphori*', 'uplifting', 'inspir*', 'hopeful', 'positiv*', 'positive', 'zuversicht*', 'ermutigend*', 'mutig*', 'empower*', 'erhebend*', 'befreiend*', 'beflugel*', 'aufmunternd*', 'stimmungsaufhell*', 'selbstbewusst*', 'confident', 'motivational', 'motivating', 'triumph*', 'rousing', 'optimistic', 'euphoric', 'hoffnung', 'pump up', 'pumped', 'selbstvertrauen', 'confidence', 'confidence boost', 'pep', 'beast mode', 'power up', 'kampfgeist', 'aufbruch*', 'neuanfang', 'fresh start', 'starting over', 'exhilarating', 'invigorating', 'belebend*', 'erfrischend*', 'refreshing', 'beflugelnd*'], m: ['uplifting']},
  {w: ['melanchol*', 'wehmut*', 'bittersuss*', 'bittersweet', 'nostalgi*', 'sehnsucht*', 'sehnsuchtig*', 'longing', 'schwermut*', 'elegisch*', 'elegiac', 'einsam*', 'lonely', 'loneliness', 'weltschmerz', 'wistful', 'melancholy', 'plaintive', 'klagend*', 'regretful', 'heimweh', 'homesick', 'abschied*', 'feeling blue', 'verloren*', 'weary', 'throwback', 'erinnerung*', 'memories', 'vergangene*', 'herbstgefuhl*', 'autumnal'], m: ['melancholic']},
  {w: ['dunkel*', 'duster*', 'finster*', 'unheimlich*', 'bedrohlich*', 'dark', 'darker', 'gloomy', 'ominous', 'haunting', 'spooky', 'gruselig*', 'schaurig*', 'gespenst*', 'eerie', 'makaber*', 'macabre', 'bedruckend*', 'brooding', 'sinister*', 'unsettling', 'beklemmend*', 'apokalypt*', 'apocalyptic', 'menacing', 'bleak', 'grim', 'dustere', 'scary', 'creepy', 'horror*', 'halloween', 'nihilist*', 'demonic', 'damonisch*', 'unterwelt', 'angst', 'beangstig*', 'furcht*', 'fear*', 'grimy', 'dreckig*', 'gothic', 'unheilvoll*', 'abgrund*', 'schatten*', 'shadow*', 'dystop*', 'nightmar*', 'albtraum*', 'alptraum*', 'finstere'], m: ['dark']},
  {w: ['nachdenklich*', 'besinnlich*', 'introspekti*', 'meditati*', 'reflective', 'reflecti*', 'thoughtful', 'pensive', 'kontemplativ*', 'contemplative', 'philosoph*', 'tiefgrundig*', 'tiefsinnig*', 'grubel*', 'spirituell*', 'spiritual', 'andachtig*', 'sakral*', 'sacred', 'devotional', 'zum nachdenken', 'innehalten', 'introspective', 'cerebral', 'searching', 'ernst*', 'serious', 'solemn', 'andacht', 'gebet*', 'prayer', 'stille momente', 'quiet moment', 'reflecting', 'zum innehalten', 'poetisch*', 'poetic', 'lyrisch*', 'nachdenkliche*'], m: ['reflective']},
  {w: ['frohlich*', 'glucklich*', 'heiter*', 'lustig*', 'gut gelaunt*', 'gute laune', 'happy', 'cheerful', 'feel good', 'feelgood', 'joyful', 'fun', 'ausgelassen*', 'verspielt*', 'playful', 'spass*', 'witzig*', 'humorvoll*', 'humorous', 'albern*', 'silly', 'quirky', 'skurril*', 'freude*', 'freudig*', 'joy*', 'jubel*', 'gleeful', 'jovial', 'unbeschwert*', 'carefree', 'wohlfuhl*', 'gut drauf', 'lebensfroh*', 'lebensfreude', 'frohsinn', 'ubermutig*', 'bright', 'froh', 'celebratory', 'festlich*', 'funny', 'whimsy', 'cheery', 'good time*', 'good vibes', 'gute vibes', 'sing along', 'singalong', 'mitsing*', 'zum mitsingen', 'mood booster', 'stimmungsmacher', 'gute stimmung', 'friendly', 'freundlich*', 'festive', 'unterhaltsam*', 'sorgenfrei*', 'delightful', 'ebullient', 'vergnugt*', 'beschwipst*', 'aufgekratzt*'], m: ['happy']},
  {w: ['romanti*', 'verliebt*', 'kuschel*', 'zweisamkeit', 'kerzenschein', 'candlelight', 'liebe', 'love', 'date', 'zartlich*', 'tender', 'innig*', 'intim*', 'intimate', 'leidenschaft*', 'passionate', 'valentin*', 'hochzeit*', 'wedding', 'first dance', 'schmus*', 'schnulz*', 'zu zweit', 'verknallt*', 'date night', 'in love', 'romance', 'zweisam*', 'kuschelig*', 'fur zwei', 'for two', 'candle light'], m: ['romantic']},
  {w: ['atmospharisch*', 'atmospheric', 'stimmungsvoll*', 'moody', 'mystisch*', 'mystical', 'mysterios*', 'mysterious', 'geheimnisvoll*', 'enigmatic', 'cineastisch*', 'cinematic', 'filmisch*', 'nachtlich*', 'nocturnal', 'flachig*', 'klangteppich*', 'texturen', 'lush', 'opulent*', 'nebel*', 'neblig*', 'misty', 'foggy', 'kuhl*', 'unterkuhlt*'], m: ['atmospheric']},
  {w: ['gefuhlvoll*', 'emotional*', 'beruhrend*', 'bewegend*', 'ergreifend*', 'moving', 'touching', 'heartfelt', 'kathartisch*', 'cathartic', 'poignant', 'ruhrend*', 'zu tranen', 'tearjerker*', 'aufwuhlend*', 'sentimental*', 'seelenvoll*', 'gefuhl*', 'emotion*', 'innerlich*', 'gansehaut', 'goosebumps', 'tenderness', 'sehnsuchtsvoll*', 'herzlich*', 'aus tiefstem herzen', 'soulful ballads'], m: ['emotional']},
  {w: ['episch*', 'bombastisch*', 'monumental*', 'gewaltig*', 'epic', 'majestic', 'majestatisch*', 'dramatisch*', 'dramatic', 'heroisch*', 'heroic', 'heldenhaft*', 'erhaben*', 'hymnisch*', 'hymne*', 'anthem*', 'triumphant', 'feierlich*', 'stately', 'pompos*', 'grandios*', 'grand', 'theatral*', 'theatrical', 'gross angelegt*', 'sweeping', 'grosse gefuhle', 'hymnen', 'anthems', 'stadion*', 'stadium', 'arena*', 'imposant*', 'pathos', 'pathetisch*', 'sublime', 'maximalist*', 'getragen*', 'gross besetzt*', 'prachtig*'], m: ['epic']},
  {w: ['intensiv*', 'kraftvoll*', 'intense', 'powerful', 'packend*', 'mitreissend*', 'heftig*', 'druckvoll*', 'wuchtig*', 'explosiv*', 'explosive', 'feurig*', 'fiery', 'fierce', 'hart*', 'harter', 'heavy', 'spannend*', 'suspense*', 'tense', 'angespannt*', 'drangend*', 'urgent', 'visceral', 'kompromisslos*', 'uncompromising', 'krachend*', 'angsty', 'nervos*', 'nervous', 'unruhig*', 'restless', 'anxious', 'angstlich*', 'rastlos*', 'geladen*', 'unter strom', 'adrenalin*', 'thrilling', 'primal', 'raw', 'roh*', 'ungeschliffen*', 'relentless', 'unerbittlich*', 'fiebrig*', 'feverish', 'kantig*', 'schrill*', 'gritty', 'erschutternd*'], m: ['intense'], e: [4, 5], hi: true},
  {w: ['aggressiv*', 'wutend*', 'wut', 'zornig*', 'brutal*', 'aggressive', 'angry', 'rage', 'rebellisch*', 'rebellious', 'hass*', 'hostile', 'feindselig*', 'savage', 'brachial*', 'defiant', 'trotzig*', 'confrontational', 'wild und laut', 'zornig', 'agro', 'aggro', 'furious', 'wutentbrannt*', 'zerstorer*', 'destructive', 'kampferisch*', 'militant*'], m: ['aggressive'], e: [4, 5], hi: true},
  {w: ['sinnlich*', 'erotisch*', 'verfuhrerisch*', 'sexy', 'sensual', 'seductive', 'sultry', 'sexuell*', 'sexual', 'lasziv*', 'samtig*', 'velvet*', 'smoky', 'rauchig*'], m: ['sensual']},
  {w: ['traurig*', 'trauer', 'liebeskummer', 'herzschmerz', 'deprimier*', 'weinen', 'sad', 'sadness', 'heartbreak', 'depressing', 'niedergeschlagen*', 'bedruckt*', 'depressiv*', 'tragisch*', 'tragic', 'herzzerreiss*', 'heartbroken', 'heartache', 'verzweif*', 'desperate', 'kummer*', 'schmerz*', 'grief', 'trauer*', 'tranen', 'tears', 'trennung', 'breakup', 'break up', 'somber', 'sombre', 'trostlos*', 'funeral', 'beerdigung', 'feeling down', 'unglucklich*', 'anguish*', 'heartrending', 'bad day', 'schlechter tag', 'mieser tag', 'life sucks', 'tief traurig', 'tod', 'death', 'verlust*', 'loss', 'lonely hearts'], m: ['sad']},

  {w: ['ballade*', 'ballad*', 'schmachtfetzen', 'herzschmerzlied*'], m: ['emotional', 'romantic'], e: [1, 3]},

  {w: ['eingangig*', 'catchy', 'ohrwurm*', 'mainstream', 'radiotauglich*', 'massentauglich*', 'radio friendly', 'popular'], m: ['happy'], fx: 'main', opt: true},

  /* attributes of the audio analysis (fx, essentia.js fxOf): instruments, voice, sound, listening */
  {w: ['klavier*', 'piano*', 'pianist*', 'flugel', 'konzertflugel'], fx: 'i:piano'},
  {w: ['e piano*', 'epiano*', 'electric piano*', 'wurlitzer'], fx: 'i:electricpiano'},
  {w: ['rhodes', 'fender rhodes'], fx: 'i:rhodes'},
  {w: ['gitarre*', 'guitar', 'guitars', 'gitarrist*', 'guitarist*'], fx: 'i:guitar'},
  {w: ['akustikgitarre*', 'akustische gitarre*', 'acoustic guitar*', 'wandergitarre*', 'westerngitarre*'], fx: 'i:acousticguitar'},
  {w: ['konzertgitarre*', 'klassische gitarre*', 'spanische gitarre*', 'classical guitar*', 'nylon gitarre*'], fx: 'i:classicalguitar'},
  {w: ['e gitarre*', 'egitarre*', 'elektrische gitarre*', 'electric guitar*', 'gitarrensolo*', 'guitar solo*', 'verzerrte gitarre*',
       'gitarrenriff*', 'guitar riff*'], fx: 'i:electricguitar'},
  {w: ['bassgitarre*', 'e bass', 'bass guitar*', 'basslauf*', 'bassline*', 'basslinie*'], fx: 'i:bass'},
  {w: ['kontrabass*', 'double bass', 'upright bass', 'standbass'], fx: 'i:doublebass'},
  {w: ['schlagzeug*', 'drums', 'drummer*', 'trommel*', 'getrommel'], fx: 'i:drums'},
  {w: ['drumcomputer*', 'drum machine*', 'beatbox*'], fx: 'i:drummachine'},
  {w: ['percussion*', 'perkussion*', 'schlagwerk*'], fx: 'i:percussion'},
  {w: ['bongo*', 'conga*'], fx: 'i:bongo'},
  {w: ['glocke*', 'glockenspiel*', 'bells', 'glockchen'], fx: 'i:bell'},
  {w: ['saxophon*', 'saxofon*', 'sax', 'saxophone*', 'saxophonist*', 'tenorsax*', 'altsax*'], fx: 'i:saxophone'},
  {w: ['trompete*', 'trumpet*', 'trompeter*'], fx: 'i:trumpet'},
  {w: ['posaune*', 'trombone*'], fx: 'i:trombone'},
  {w: ['blaser', 'blasersatz', 'blechblaser*', 'horn section', 'brass section', 'blaserensemble'], fx: 'i:brass'},
  {w: ['waldhorn*', 'french horn', 'horner'], fx: 'i:horn'},
  {w: ['klarinette*', 'clarinet*'], fx: 'i:clarinet'},
  {w: ['flote*', 'querflote*', 'flute*', 'panflote*', 'blockflote*'], fx: 'i:flute'},
  {w: ['oboe*'], fx: 'i:oboe'},
  {w: ['streicher*', 'streichorchester*', 'strings', 'string section', 'streichersatz'], fx: 'i:strings'},
  {w: ['geige*', 'violine*', 'violin*', 'fiddle*', 'geiger*'], fx: 'i:violin'},
  {w: ['bratsche*', 'viola'], fx: 'i:viola'},
  {w: ['cello*', 'celli', 'violoncello*', 'cellist*'], fx: 'i:cello'},
  {w: ['harfe*', 'harp', 'harps', 'harfenist*'], fx: 'i:harp'},
  {w: ['orgel', 'orgeln', 'hammond*', 'organ', 'organs'], fx: 'i:organ'},
  {w: ['kirchenorgel*', 'pfeifenorgel*', 'pipe organ*', 'orgelmusik'], fx: 'i:pipeorgan'},
  {w: ['akkordeon*', 'ziehharmonika*', 'accordion*', 'schifferklavier*', 'quetschkommode'], fx: 'i:accordion'},
  {w: ['mundharmonika*', 'harmonica*', 'blues harp'], fx: 'i:harmonica'},
  {w: ['synthesizer*', 'synthie*', 'synthi', 'synth', 'synths', 'moog', 'analog synth*'], fx: 'i:synthesizer'},
  {w: ['keyboard*', 'keys'], fx: 'i:keyboard'},
  {w: ['sampler', 'samples', 'gesampelt*'], fx: 'i:sampler'},
  {w: ['frauenstimme*', 'sangerin*', 'weiblich* gesang*', 'weiblich* stimme*', 'female vocal*', 'female voice*', 'female singer*',
       'diva', 'diven', 'frauengesang'], fx: 'v:female'},
  {w: ['mannerstimme*', 'sanger', 'mannlich* gesang*', 'mannlich* stimme*', 'male vocal*', 'male voice*', 'male singer*', 'mannergesang'],
   fx: 'v:male'},
  {w: ['instrumental*', 'ohne gesang', 'ohne stimme*', 'ohne text', 'no vocals', 'without vocals', 'no singing', 'nur instrumente'], fx: 'v:instr'},
  {w: ['gesang*', 'mit gesang', 'vocals', 'singing', 'gesungen*', 'stimme', 'stimmen'], fx: 'v:vocal'},
  {w: ['heller klang', 'hell klingend*', 'brillant*', 'strahlend* klang*', 'bright sound*', 'crisp'], fx: 'c:bright'},
  {w: ['dunkler klang', 'dunkel klingend*', 'warmer klang', 'warm klingend*', 'warm sound*', 'dark sound*', 'mellow sound*'], fx: 'c:dark'},
  {w: ['zum zuhoren', 'zum hinhoren', 'genau hinhoren', 'aufmerksam*', 'active listening', 'lean forward', 'anspruchsvoll*', 'fesselnd*'], fx: 'fg'},
  {w: ['nische*', 'niche', 'experimentell*', 'avantgard*', 'abseitig*', 'sperrig*', 'obscure', 'schrag*', 'eigenwillig*'], fx: 'niche'},
  {w: ['retro*', 'vintage'], fx: 't:retro'},

  /* energy */
  {w: ['leise*', 'sanft*', 'zart*', 'gemachlich*', 'soft', 'gentle', 'quiet', 'low energy', 'wenig energie'], e: [1, 2], lo: true},
  {w: ['langsam*', 'slow', 'slower'], e: [1, 2], bpm: 'slow', lo: true},
  {w: ['hintergrund*', 'background', 'nebenbei', 'unaufdringlich*', 'unobtrusive'], e: [1, 3], fx: 'bg', opt: true},
  {w: ['dezent*', 'unaufgeregt*', 'zuruckhaltend*', 'understated', 'subtle', 'delicate', 'filigran*',
       'minimal', 'sparse', 'reduziert*', 'spartanisch*', 'muted', 'gedimmt*', 'leise im hintergrund', 'sanfte*'], e: [1, 2], lo: true},
  {w: ['groov*', 'swingend*', 'swinging', 'federnd*', 'bouncy', 'hupfend*', 'leichtfussig*', 'sprightly', 'rhythmisch*', 'ansteckend*', 'infectious', 'toe tap*', 'fusswipp*', 'mitwipp*', 'wipp*'], e: [3, 4]},
  {w: ['mittel', 'mittlere energie', 'moderat*', 'medium', 'mid tempo', 'midtempo'], e: [2, 4]},
  {w: ['energiegeladen*', 'energisch*', 'energie', 'wild*', 'laut*', 'power*', 'treibend*', 'peppig*', 'flott*', 'schwungvoll*', 'lebhaft*', 'tanzbar*',
       'energetic', 'energy', 'upbeat', 'loud', 'high energy', 'danceable', 'lively', 'banger*',
       'rasant*', 'furios*', 'ekstatisch*', 'ecstatic', 'pulsierend*', 'pulsing', 'driving', 'stampfend*', 'pumpend*', 'pumping', 'kinetic',
       'aufgedreht*', 'spritzig*', 'temporeich*', 'rowdy', 'raucous', 'boisterous', 'exuberant', 'zum abgehen', 'abgehen', 'animated', 'hyper', 'turnt', 'get turnt', 'lit', 'hype*', 'nonstop', 'non stop', 'high octane', 'auf die zwolf', 'abfeiern', 'riotous', 'throbbing', 'stampfende*', 'wummernd*', 'hammernd*'], e: [4, 5], hi: true},
  {w: ['schnell*', 'fast', 'faster', 'uptempo', 'up tempo'], e: [4, 5], bpm: 'fast', hi: true},
  {w: ['volle power', 'vollgas', 'voll auf die ohren', 'extrem*', 'full power', 'maximum energy'], e: [5, 5], hi: true},

  /* situations (only when the text names no mood or energy itself) */
  {w: ['abend*', 'feierabend', 'nacht*', 'spat abends', 'spatabends', 'spater stunde', 'mitternacht*', 'late night', 'late evening', 'midnight*', 'after dark', 'wee hours', 'small hours', 'night*', 'evening*', 'tonight'], sit: true, m: ['relaxed', 'calm'], e: [1, 3]},
  {w: ['einschlafen', 'schlafen', 'zum schlafen', 'schlaf*', 'gute nacht', 'sleep*', 'bedtime', 'zur ruhe kommen', 'nickerchen', 'nap', 'lullab*', 'wiegenlied*', 'schlaflied*', 'gute nacht lied*', 'deep sleep', 'tiefschlaf'], sit: true, m: ['calm', 'relaxed'], e: [1, 2]},
  {w: ['morgen*', 'fruh*', 'aufwachen', 'sonntag*', 'brunch', 'kaffee', 'morning*', 'breakfast', 'coffee', 'sunday*', 'wake up', 'aufstehen', 'tee', 'tea', 'fruhstuck*', 'nachmittag*', 'afternoon', 'balkon', 'veranda', 'terrasse', 'porch', 'patio', 'teatime'], sit: true, m: ['relaxed', 'happy'], e: [2, 3]},
  {w: ['party*', 'feier*', 'fete', 'tanzen', 'tanz', 'club*', 'dance floor', 'dancefloor', 'dancing', 'geburtstag*', 'birthday', 'silvester', 'new year*', 'neujahr', 'disco abend', 'houseparty', 'house party', 'gartenparty', 'grillparty', 'poolparty', 'strandparty', 'beach party', 'vorglühen', 'vorgluhen', 'pregame', 'celebrat*', 'tailgate', 'tailgating', 'abfeiern gehen', 'ausgehen', 'going out', 'night out', 'clubbing', 'rave*'], sit: true, m: ['happy', 'uplifting'], e: [4, 5]},
  {w: ['sport*', 'training*', 'trainieren', 'workout', 'joggen', 'laufen', 'fitness*', 'gym', 'running', 'radfahren', 'cardio', 'aufwarmen', 'warm up', 'warming up', 'krafttraining', 'hiit', 'spinning', 'rennrad*', 'radtour', 'schwimmen', 'swimming', 'skifahren', 'skiing', 'pilates', 'spinning class', 'crossfit', 'boxen', 'boxing', 'hanteln', 'lauftraining', 'marathon'], sit: true, m: ['uplifting', 'intense'], e: [4, 5]},
  {w: ['arbeit*', 'buro', 'konzentr*', 'lernen', 'fokus*', 'lesen', 'focus*', 'study*', 'studying', 'work*', 'reading', 'homeoffice', 'home office', 'deep focus', 'produktiv*', 'productiv*', 'schreiben', 'writing', 'coding', 'programmieren', 'brainstorm*', 'denken', 'concentration', 'klausur*', 'prufung*', 'exam*', 'hausaufgaben', 'homework', 'nachtschicht', 'all nighter'], sit: true, m: ['calm', 'atmospheric'], e: [1, 3]},
  {w: ['autofahrt*', 'roadtrip', 'road trip', 'autobahn', 'im auto', 'unterwegs', 'reise*', 'car', 'on the road', 'pendeln', 'commute', 'zugfahrt', 'bahnfahrt', 'im zug', 'train', 'cruisen', 'cruising', 'drive', 'driving home'], sit: true, m: ['uplifting', 'happy'], e: [3, 4]},
  {w: ['kochen', 'abendessen', 'dinner*', 'essen', 'cooking', 'mittagessen', 'lunch', 'backen', 'baking', 'picknick', 'picnic', 'cocktail*', 'aperitif', 'apero', 'weinabend', 'wein', 'wine', 'gaste', 'guests', 'dinnerparty', 'dinner with friends', 'dinner music', 'tischmusik', 'festessen', 'raclette', 'fondue', 'familienessen'], sit: true, m: ['happy', 'relaxed'], e: [2, 3]},
  {w: ['regen*', 'regnerisch*', 'verregnet*', 'grau*', 'herbst*', 'november', 'rain*', 'autumn', 'grey', 'gray', 'trub*', 'cloudy', 'bewolkt*', 'nebeltag', 'laub', 'blatter', 'herbstlaub', 'fallende blatter', 'kurbis*', 'pullover', 'jackenwetter', 'herbstspaziergang'], sit: true, m: ['melancholic', 'reflective'], e: [1, 3]},
  {w: ['sommer*', 'sonne*', 'sonnig*', 'strand*', 'urlaub*', 'grillen', 'summer*', 'sunny', 'sunshine', 'beach', 'holiday*', 'vacation', 'grill*', 'bbq', 'barbecue', 'pool*', 'cabrio', 'insel*', 'island', 'tropisch*', 'tropical', 'sonnenschein', 'biergarten', 'cookout', 'outdoor*', 'draussen', 'im freien', 'sommerabend*', 'sommernacht*', 'freibad', 'badesee', 'eis essen'], sit: true, m: ['happy', 'uplifting'], e: [3, 4]},
  {w: ['winter*', 'schnee', 'kamin*', 'snow', 'fireplace', 'wintry', 'kalt*', 'cold', 'frost*', 'cozy', 'cosy', 'hygge', 'decke', 'sofa', 'couch', 'kuschelsocken', 'tee am kamin', 'winterabend*', 'winternacht*', 'schneefall', 'eisig*', 'icy'], sit: true, m: ['calm', 'reflective'], e: [1, 3]},
  {w: ['lagerfeuer', 'campfire'], sit: true, m: ['relaxed'], e: [1, 3]},
  {w: ['yoga', 'meditation', 'meditieren', 'achtsam*', 'mindful*', 'wellness', 'spa', 'sauna', 'massage', 'badewanne', 'bath', 'bubble bath', 'stressabbau', 'stress relief', 'entspannungsbad'],
   sit: true, m: ['calm', 'relaxed'], e: [1, 2]},
  {w: ['putzen', 'aufraumen', 'hausarbeit', 'haushalt', 'cleaning', 'housework', 'chores', 'fruhjahrsputz', 'staubsaugen', 'dusche', 'unter der dusche', 'shower', 'singing in the shower', 'bugeln', 'wasche', 'laundry', 'einkaufen', 'shopping'], sit: true, m: ['happy', 'uplifting'], e: [3, 4]},
  {w: ['fruhling*', 'fruhjahr', 'springtime', 'blute*', 'bloom*'], sit: true, m: ['happy', 'uplifting'], e: [2, 4]},
  {w: ['sonnenuntergang', 'sunset', 'abendsonne', 'golden hour', 'dammerung', 'dusk', 'twilight', 'abendrot', 'abendlicht', 'dammerlicht', 'tagesausklang', 'sundown'], sit: true, m: ['relaxed', 'dreamy'], e: [2, 3]},
  {w: ['sonnenaufgang', 'sunrise', 'morgengrauen', 'dawn'], sit: true, m: ['calm', 'uplifting'], e: [1, 3]},
  {w: ['meer', 'ozean*', 'ocean*', 'kuste', 'seaside', 'wellen', 'waves', 'am see', 'lake'], sit: true, m: ['relaxed', 'dreamy'], e: [1, 3]},
  {w: ['mondschein', 'moonlight', 'mondnacht', 'mondlicht', 'mondhell*', 'vollmond*', 'full moon', 'moonlit', 'moonshine', 'sterne*', 'sternenhimmel', 'stars', 'starry', 'weltall', 'weltraum', 'outer space', 'kosmisch*', 'cosmic'],
   sit: true, m: ['dreamy', 'atmospheric'], e: [1, 3]},
  {w: ['sturm', 'sturmisch*', 'gewitter', 'storm*', 'unwetter'], sit: true, m: ['dark', 'intense'], e: [3, 5]},
  {w: ['wochenende', 'weekend', 'freitag*', 'friday', 'samstag*', 'saturday'], sit: true, m: ['happy', 'uplifting'], e: [3, 4]},
  {w: ['montag*', 'monday', 'motivation'], sit: true, m: ['uplifting'], e: [3, 4]},
  {w: ['bar', 'kneipe', 'pub', 'cafe', 'coffee shop', 'cafehaus', 'kaffeehaus'], sit: true, m: ['relaxed', 'happy'], e: [2, 3]},
  {w: ['gaming', 'zocken', 'videospiel*', 'game night', 'spieleabend'], sit: true, m: ['intense', 'uplifting'], e: [3, 5]},
  {w: ['heimweg', 'nach hause', 'going home', 'heimfahrt', 'nachtfahrt', 'night drive'], sit: true, m: ['reflective', 'atmospheric'], e: [2, 3]},
  {w: ['spaziergang', 'spazieren', 'walk', 'wandern', 'wanderung', 'hiking', 'hike', 'natur', 'in der natur', 'nature', 'wald', 'waldspaziergang', 'forest', 'berge', 'mountains', 'garten*', 'gartner*', 'garden*', 'gardening'], sit: true, m: ['relaxed', 'reflective'], e: [2, 3]},

  /* discovery */
  {w: ['lieblings*', 'favorit*', 'bekannt*', 'meistgehort*', 'oft gehort*', 'beste', 'besten', 'best of', 'hits', 'favourite*', 'favorite*', 'most played', 'classics'], d: 0},
  {w: ['unbekannt*', 'selten*', 'vergessen*', 'versteckt*', 'perle*', 'schatze', 'entdeck*', 'lange nicht gehort*', 'nie gehort*', 'neues',
       'hidden gem*', 'gems', 'rarely', 'forgotten', 'deep cuts', 'discover*', 'unheard', 'new to me'], d: 1},
  {w: ['gemischt*', 'ausgewogen*', 'abwechslungsreich*', 'balanced', 'varied'], d: 0.5}
];

/* genres and styles the library may name differently: the words of the text -> names to look up (whole words inside
   the library's genre and style names, "jazz" also finds "Acid Jazz") */
var CONCEPTS = [
  {w: ['orchester', 'orchestermusik', 'orchestra', 'grosses orchester', 'mit orchester'], t: ['classical', 'klassik', 'orchestral', 'klassisch'], fx: 'i:orchestra', fxFirst: true},
  {w: ['klassik', 'klassische musik', 'classical', 'sinfonie', 'sinfonien', 'symphonie', 'symphonien', 'symphony'], t: ['classical', 'klassik', 'orchestral', 'klassisch']},
  {w: ['elektro', 'electronica', 'electronic', 'electro', 'elektronische musik', 'electronic music'], t: ['electronic', 'electronica', 'elektronisch', 'elektro', 'electro']},
  /* adjectives: alone they mean the genre ("etwas Jazziges"); right before another genre or style they only describe it
     ("symphonischer Metal" is Metal, see ADJ in parse) */
  {adj: true, w: ['klassisch*', 'orchestral*', 'orchestr*', 'sinfoni*', 'symphon*'], t: ['classical', 'klassik', 'orchestral', 'klassisch']},
  {adj: true, w: ['elektronisch*', 'electronic*'], t: ['electronic', 'electronica', 'elektronisch', 'elektro', 'electro']},
  {adj: true, w: ['jazzig*', 'jazzy'], t: ['jazz']},
  {adj: true, w: ['rockig*', 'rocky'], t: ['rock']},
  {adj: true, w: ['bluesig*', 'bluesy'], t: ['blues']},
  {adj: true, w: ['funky', 'funkig*'], t: ['funk', 'funky']},
  {adj: true, w: ['soulig*', 'soulful'], t: ['soul']},
  {adj: true, w: ['poppig*', 'poppy'], t: ['pop']},
  {w: ['hip hop', 'hiphop', 'rap'], t: ['hip hop', 'hiphop', 'rap']},
  {w: ['trip hop', 'triphop'], t: ['trip hop']},
  {w: ['drum and bass', 'drum & bass', 'drum n bass', 'dnb'], t: ['drum and bass', 'drum & bass', 'drum n bass']},
  {w: ['r&b', 'rnb', 'r and b'], t: ['r&b', 'rnb']},
  {w: ['filmmusik', 'soundtrack*', 'score', 'film score', 'musical*'], t: ['stage & screen', 'soundtrack', 'score', 'filmmusik', 'cinematic'], fx: 't:film'},
  {w: ['blasmusik', 'marschmusik', 'marsch*', 'brass band', 'militarmusik'], t: ['brass & military', 'brass', 'military', 'blasmusik']},
  {w: ['kinderlied*', 'kindermusik', 'kinder', 'children*', 'kids'], t: ['children s', 'children', 'kinder', 'kindermusik'], fx: 't:children'},
  {w: ['lateinamerikanisch*', 'latin*', 'latino'], t: ['latin']},
  {w: ['liedermacher*', 'singer songwriter'], t: ['singer songwriter', 'liedermacher']},
  {w: ['akustisch*', 'unplugged', 'acoustic'], t: ['acoustic', 'akustisch', 'unplugged'], fx: 's:acoustic', fxFirst: true},
  {w: ['weltmusik', 'world music', 'world'], t: ['world', 'weltmusik']},
  {w: ['tanzmusik', 'dance music'], t: ['dance']},
  {w: ['schwermetall', 'heavy metal'], t: ['heavy metal']},
  {w: ['volksmusik', 'folk*'], t: ['folk', 'volksmusik']},
  {w: ['oper', 'opern', 'opera', 'operas', 'arie', 'arien', 'arias'], t: ['opera', 'oper']},
  {w: ['weihnacht*', 'christmas', 'xmas'], t: ['christmas', 'weihnachten', 'weihnachtsmusik', 'xmas'], fx: 't:christmas'}
];

/* adjective + genre = a Discogs style ("symphonischer Rock" = Symphonic Rock, "jazziger Rock" = Jazz-Rock). pick: what
   to look for, in this order (ds: Discogs style of the tracks, style: Mood Mix style, genre: the library's genre); wide: says
   less than the words (Rock for "jazziger Rock"), then the first word is listed as not understood */
var COMBOS = [
  {w: ['symphon* rock*', 'symphon* prog*', 'symphon* progressiv* rock*', 'symphon* art rock', 'sinfoni* rock*', 'sinfoni* prog*',
       'sinfoni* progressiv* rock*', 'orchestral* rock*', 'orchestral* prog*', 'orchestral* progressiv* rock*', 'symphonic prog*'],   /* "Symphonic Rock" itself: the Discogs style alone */
   /* Discogs' Symphonic Rock also holds orchestras playing rock (London Symphony plays Queen); meant here is prog with
      symphonic parts (Alan Parsons Project): prog rock is required, Symphonic Rock only brings its tracks forward */
   pick: [{style: 'progressive rock'}, {ds: 'Prog Rock'}, {genre: 'rock', wide: true}], prefer: 'Symphonic Rock'},
  {w: ['progressiv* rock*', 'prog rock', 'prog', 'progrock', 'progressive'], pick: [{style: 'progressive rock'}, {ds: 'Prog Rock'}, {genre: 'rock', wide: true}]},
  {w: ['progressiv* metal*', 'prog metal'], pick: [{ds: 'Progressive Metal'}, {style: 'metal', wide: true}, {genre: 'metal', wide: true}]},
  {w: ['jazzig* rock*', 'jazz rock*', 'jazzrock', 'jazz-rock'], pick: [{ds: 'Jazz-Rock'}, {ds: 'Fusion'}, {style: 'jazz fusion'}, {genre: 'rock', wide: true}]},
  {w: ['rockig* jazz*', 'fusion jazz', 'jazz fusion'], pick: [{style: 'jazz fusion'}, {ds: 'Fusion'}, {ds: 'Jazz-Rock'}, {genre: 'jazz', wide: true}]},
  {w: ['elektronisch* pop*', 'electronic pop', 'elektropop', 'electropop', 'synth pop', 'synthpop'], pick: [{ds: 'Synth-pop'}, {genre: 'pop', wide: true}]},
  {w: ['folkig* rock*', 'folk rock*', 'folkrock'], pick: [{ds: 'Folk Rock'}, {genre: 'rock', wide: true}]},
  {w: ['poppig* rock*', 'pop rock', 'poprock'], pick: [{ds: 'Pop Rock'}, {genre: 'rock', wide: true}]},
  {w: ['klassisch* rock*', 'classic rock'], pick: [{ds: 'Classic Rock'}, {genre: 'rock', wide: true}]},
  {w: ['psychedelisch* rock*', 'psychedelic rock'], pick: [{ds: 'Psychedelic Rock'}, {style: 'psychedelic'}, {genre: 'rock', wide: true}]},
  {w: ['space rock', 'spacerock', 'weltraum* rock*'], pick: [{ds: 'Space Rock'}, {genre: 'rock', wide: true}]},
  {w: ['bluesig* rock*', 'blues rock', 'bluesrock'], pick: [{ds: 'Blues Rock'}, {genre: 'rock', wide: true}]},
  {w: ['elektronisch* jazz*', 'nu jazz'], pick: [{ds: 'Nu Jazz'}, {genre: 'jazz', wide: true}]},
  /* "contemporary" / "zeitgenössisch" alone is an everyday word (DS_SKIP); in front of a genre it names the modern branch */
  {w: ['contemporary jazz', 'zeitgenossisch* jazz*'], pick: [{ds: 'Contemporary Jazz'}, {style: 'contemporary jazz'}, {genre: 'jazz', wide: true}]},
  {w: ['contemporary classical', 'contemporary klassik', 'zeitgenossisch* klassik', 'zeitgenossisch* klassisch*', 'zeitgenossisch* musik',
       'neue musik', 'modern classical', 'moderne klassik', 'zeitgenossisch* kompon*'],
   pick: [{ds: 'Contemporary'}, {ds: 'Modern Classical'}, {style: 'contemporary classical'}, {style: 'modern classical'}, {genre: 'classical', wide: true}]},
  {w: ['zeitgenossisch* klavier*', 'contemporary piano', 'zeitgenossisch* piano*', 'modern* klaviermusik', 'modern piano'],
   pick: [{ds: 'Contemporary'}, {ds: 'Modern Classical'}, {style: 'contemporary classical'}, {style: 'modern classical'}, {genre: 'classical', wide: true}], fx: 'i:piano'},
  /* "alternative": alone (Alternative Eighties, alternative Musik) the whole indie / new wave branch, every style of it the
     library has (all: true); before Rock or Pop the one style */
  {w: ['alternativ* rock*', 'alternative rock', 'alternativrock', 'alternative-rock', 'alt rock', 'alt-rock'],
   pick: [{ds: 'Alternative Rock'}, {style: 'alternative rock'}, {style: 'alternative'}, {ds: 'Indie Rock'}, {genre: 'rock', wide: true}]},
  {w: ['alternativ* pop*', 'alternative pop', 'alternativpop', 'alt pop', 'alt-pop'],
   pick: [{ds: 'Indie Pop'}, {style: 'indie pop'}, {style: 'alternative pop'}, {style: 'alternative'}, {genre: 'pop', wide: true}]},
  {w: ['alternativ*', 'alternative', 'alternative musik', 'alternative music', 'alternativmusik', 'alternative szene'], all: true,
   pick: [{ds: 'Alternative Rock'}, {ds: 'Indie Rock'}, {ds: 'Indie Pop'}, {ds: 'New Wave'}, {ds: 'Post-Punk'},
          {style: 'alternative'}, {style: 'alternative rock'}, {style: 'indie'}, {style: 'indie rock'}, {style: 'indie pop'}, {style: 'new wave'}, {style: 'post-punk'},
          {genre: 'rock', wide: true}]},
  {w: ['contemporary r&b', 'contemporary rnb', 'zeitgenossisch* r&b', 'modern* r&b'], pick: [{ds: 'Contemporary R&B'}, {style: 'rnb'}, {style: 'r&b'}]},
  /* "neo" in front of a genre: the revival of it */
  {w: ['neo prog*', 'neoprog*', 'neo progressiv*'], pick: [{style: 'neo-prog'}, {style: 'neo prog'}, {style: 'neoprog'}, {style: 'progressive rock', wide: true}, {ds: 'Prog Rock', wide: true}, {genre: 'rock', wide: true}]},
  {w: ['neo klassik*', 'neoklassik*', 'neo klassisch*', 'neoklassisch*', 'neo classical', 'neoclassical', 'neo classic'],
   pick: [{ds: 'Neo-Classical'}, {style: 'neoclassical'}, {style: 'neo-classical'}, {style: 'modern classical'}, {genre: 'classical', wide: true}]},
  {w: ['neo romanti*', 'neoromanti*'], pick: [{ds: 'Neo-Romantic'}, {style: 'neo-romantic'}, {genre: 'classical', wide: true}]},
  {w: ['neo soul', 'neosoul'], pick: [{ds: 'Neo Soul'}, {style: 'neo soul'}, {style: 'neo-soul'}, {genre: 'funk / soul', wide: true}, {genre: 'soul', wide: true}]},
  {w: ['neo folk', 'neofolk'], pick: [{ds: 'Neofolk'}, {style: 'neofolk'}, {genre: 'folk, world, & country', wide: true}, {genre: 'folk', wide: true}]},
  {w: ['neo psychedeli*', 'neopsychedeli*'], pick: [{style: 'neo-psychedelia'}, {ds: 'Psychedelic Rock', wide: true}, {genre: 'rock', wide: true}]}
];

/* names of the library that are no real genre (never matched from the text) */
var NO_GENRE = {other: 1, others: 1, unknown: 1, misc: 1, sonstige: 1, sonstiges: 1, various: 1, none: 1, genre: 1, andere: 1, divers: 1, mix: 1, music: 1, musik: 1};

/* Discogs styles that are everyday words or mean something else alone ("Instrumental" is Hip Hop there): not from the text */
var DS_SKIP = {son: 1, mod: 1, oi: 1, story: 1, theme: 1, education: 1, educational: 1, interview: 1, dialogue: 1, political: 1, religious: 1,
  promotional: 1, abstract: 1, contemporary: 1, modern: 1, twist: 1, screw: 1, bounce: 1, conscious: 1, ghetto: 1, tribal: 1, instrumental: 1,
  monolog: 1, beatdown: 1, novelty: 1, vocal: 1, latin: 1, boogie: 1};

var NEG = {kein: 1, keine: 1, keinen: 1, keiner: 1, keinem: 1, ohne: 1, no: 1, without: 1, nix: 1, nichts: 1};
var NOT_TOO = [['nicht', 'zu'], ['not', 'too'], ['nicht', 'so'], ['nicht', 'allzu'], ['nicht', 'ganz', 'so']];

/* filler words (never reported as "not understood") */
var FILL = ('a an and am an auf aus bei beim bisschen bitte bis da das dazu dem den der des die du ein eine einem einen einer '
  + 'eher etwas fur gern gerne gib gibt hab habe hatte hore horen ich im in ist ja jahre jahren jahrzehnt lust mach mache machen mal '
  + 'me mehr mich mir mit mix musik music noch nur oder of or play playlist please so some something song songs lieder lied titel '
  + 'track tracks stuck stucke sehr ganz richtig spiel spiele spielen the to und von was want wie wir with zeit zu zum zur '
  + 'like as als auch sowie sowas irgendwas for me i id d s like listen hear hoeren is it my some kind of sort art ziemlich echt '
  + 'leicht eher richtig total voll super schon schone schoner schones nice good gut gute guter gutes lass uns let us mood stimmung '
  + 'jetzt heute today now gerade grad bissel bisserl paar ein paar tune tunes vibe vibes sound sounds klingt klingen sachen sache zeug stuff '
  + 'er ern ers jahre nach vor ab seit bis before after since until from aus der die das '
  + 'furs fuer naturlich klang klange klangen klangwelt atmosphare platte platten album alben stucken nummern einfach bisl wenig '
  + 'am an im beim einem einer eines ins aufs while during when bei waehrend wahrend sitting sitzen dabei jeden fall jedenfalls down').split(' ');
var FILLER = {};
FILL.forEach(function(w){ if (w) FILLER[w] = 1; });
Object.keys(NEG).concat(['nicht', 'not']).forEach(function(w){ FILLER[w] = 1; });

/* number words for "eine Stunde", "zwei Stunden", "three hours" */
var NUMWORD = {ein: 1, eine: 1, einer: 1, einen: 1, one: 1, an: 1, a: 1, zwei: 2, two: 2, drei: 3, three: 3, vier: 4, four: 4, funf: 5, five: 5,
  zehn: 10, ten: 10, zwanzig: 20, twenty: 20, dreissig: 30, thirty: 30, funfzig: 50, fifty: 50, hundert: 100, hundred: 100};
var DECADEWORD = {zwanziger: 1920, dreissiger: 1930, vierziger: 1940, funfziger: 1950, sechziger: 1960, siebziger: 1970, achtziger: 1980, neunziger: 1990,
  nuller: 2000, twenties: 1920, thirties: 1930, forties: 1940, fifties: 1950, sixties: 1960, seventies: 1970, eighties: 1980, nineties: 1990, noughties: 2000};
var TRACKUNIT = {titel: 1, songs: 1, song: 1, lieder: 1, lied: 1, tracks: 1, track: 1, stuck: 1, stucke: 1, stucken: 1, nummern: 1};
var HOURUNIT = {stunde: 1, stunden: 1, std: 1, h: 1, hour: 1, hours: 1, hr: 1, hrs: 1};
var MINUNIT = {minuten: 1, minute: 1, min: 1, minutes: 1, mins: 1};

function compilePat(w) {
  var out = [];
  String(w).split(/\s+/).forEach(function(part){
    var star = /\*$/.test(part), tk = tokens(part.replace(/\*$/, ''));
    tk.forEach(function(t, i){ out.push({s: t, pre: star && i === tk.length - 1}); });
  });
  return out;
}
var PATTERNS = null;               /* the fixed word list compiled once */
function fixedPatterns() {
  if (PATTERNS) return PATTERNS;
  PATTERNS = [];
  WORDS.forEach(function(e){ e.w.forEach(function(w){ PATTERNS.push({p: compilePat(w), e: e, kind: 'word'}); }); });
  CONCEPTS.forEach(function(c){ c.w.forEach(function(w){ PATTERNS.push({p: compilePat(w), e: c, kind: 'concept'}); }); });
  COMBOS.forEach(function(c){ c.w.forEach(function(w){ PATTERNS.push({p: compilePat(w), e: c, kind: 'combo'}); }); });
  return PATTERNS;
}

/* does the token row contain the name's words in a row? */
function containsSeq(row, seq) {
  for (var i = 0; i + seq.length <= row.length; i++) {
    var ok = true;
    for (var j = 0; j < seq.length && ok; j++) if (row[i + j] !== seq[j]) ok = false;
    if (ok) return true;
  }
  return false;
}
/* library names (genres or styles) that contain one of the terms as whole words */
function lookup(names, terms) {
  var out = [];
  names.forEach(function(n){
    var row = tokens(n);
    if (terms.some(function(t){ return containsSeq(row, tokens(t)); }) && out.indexOf(n) < 0) out.push(n);
  });
  return out;
}

function matchAt(tk, used, i, p) {
  if (i + p.length > tk.length) return false;
  for (var j = 0; j < p.length; j++) {
    var t = tk[i + j];
    if (used[i + j]) return false;
    if (p[j].pre ? t.indexOf(p[j].s) !== 0 : t !== p[j].s) return false;
  }
  return true;
}
/* "kein Jazz", "ohne Metal" (-> 'neg') or "nicht zu laut" (-> 'too') right before position i; marks those words as read */
function negation(tk, used, i) {
  for (var k = 0; k < NOT_TOO.length; k++) {
    var n = NOT_TOO[k], s = i - n.length;
    if (s >= 0 && n.every(function(w, j){ return tk[s + j] === w; })) { for (var j = s; j < i; j++) used[j] = true; return 'too'; }
  }
  if (i > 0 && (NEG[tk[i - 1]] || tk[i - 1] === 'nicht' || tk[i - 1] === 'not')) { used[i - 1] = true; return 'neg'; }
  return null;
}

function numberAt(tk, i) {
  var t = tk[i];
  if (/^\d+$/.test(t)) return parseInt(t, 10);
  return NUMWORD[t] || 0;
}
function decadeOf(t) {
  var m = /^(\d{2}|\d{4})(er|ern|ers|s)?$/.exec(t);
  if (!m) return 0;
  var d = parseInt(m[1], 10);
  if (d % 10) return 0;
  if (m[1].length === 2) return d < 30 ? 2000 + d : 1900 + d;
  return d >= 1900 && d <= 2090 ? d : 0;
}

/* years, decades, length, tempo: the parts with numbers, read first */
function readNumbers(tk, used, out) {
  var spans = [];
  for (var i = 0; i < tk.length; i++) {
    if (used[i]) continue;
    var t = tk[i], nx = tk[i + 1] || '', y;
    /* decades: 80er, 1980er, 80s, "80 er", achtziger, eighties */
    var dec = DECADEWORD[t] || (/^\d{2}(er|ern|ers|s)$|^\d{4}(er|ern|ers|s)$/.test(t) ? decadeOf(t) : 0);
    if (!dec && /^\d{2}$/.test(t) && (nx === 'er' || nx === 'ern' || nx === 's')) { dec = decadeOf(t); if (dec) used[i + 1] = true; }
    if (dec) {
      used[i] = true;
      if (tk[i + 1] === 'jahre' || tk[i + 1] === 'jahren') used[i + 1] = true;
      spans.push([dec, dec + 9]); out.found.push({k: 'year', t: t});
      continue;
    }
    /* single years, with vor/nach/ab/bis and ranges */
    if (/^(19|20)\d\d$/.test(t)) {
      y = parseInt(t, 10);
      var pv = tk[i - 1] || '', lo = y, hi = y;
      if (/^(bis|von|from)$/.test(nx) && /^(19|20)\d\d$/.test(tk[i + 2] || '')) {
        hi = parseInt(tk[i + 2], 10); used[i + 1] = used[i + 2] = true;
        if (pv === 'von' || pv === 'from' || pv === 'zwischen' || pv === 'between') used[i - 1] = true;
      } else if (nx === 'and' && (pv === 'between') && /^(19|20)\d\d$/.test(tk[i + 2] || '')) {
        hi = parseInt(tk[i + 2], 10); used[i + 1] = used[i + 2] = used[i - 1] = true;
      } else if (nx === 'und' && pv === 'zwischen' && /^(19|20)\d\d$/.test(tk[i + 2] || '')) {
        hi = parseInt(tk[i + 2], 10); used[i + 1] = used[i + 2] = used[i - 1] = true;
      } else if (pv === 'vor' || pv === 'before') { lo = 0; hi = y - 1; used[i - 1] = true; }
      else if (pv === 'bis' || pv === 'until') { lo = 0; used[i - 1] = true; }
      else if (pv === 'nach' || pv === 'after') { lo = y + 1; hi = 0; used[i - 1] = true; }
      else if (pv === 'ab' || pv === 'seit' || pv === 'since' || pv === 'from') { hi = 0; used[i - 1] = true; }
      if (lo && hi && lo > hi) { var x = lo; lo = hi; hi = x; }
      used[i] = true;
      spans.push([lo, hi]); out.found.push({k: 'year', t: t});
      continue;
    }
    /* tempo: "120 bpm" */
    if (/^\d{2,3}$/.test(t) && nx === 'bpm') {
      var b = parseInt(t, 10);
      used[i] = used[i + 1] = true;
      if (b >= 40 && b <= 220) { out.bpm = [b - BPM_TOL, b + BPM_TOL]; out.found.push({k: 'bpm', t: t + ' bpm'}); }
      continue;
    }
    /* length: "30 Titel", "eine Stunde", "zwei Stunden", "90 Minuten", "halbe Stunde", "anderthalb Stunden" */
    var num = numberAt(tk, i), unit = nx, skip = 1;
    if (t === 'halbe' || t === 'half') { num = 0.5; }
    else if (t === 'anderthalb' || t === 'eineinhalb') { num = 1.5; }
    else if ((t === 'eine' || t === 'a') && (nx === 'halbe' || nx === 'half')) { num = 0.5; unit = tk[i + 2] || ''; skip = 2; }
    if (!num) continue;
    if (unit === 'an' && HOURUNIT[tk[i + 1 + skip] || '']) { unit = tk[i + 1 + skip]; skip++; }   /* "half an hour" */
    var n = 0;
    if (TRACKUNIT[unit] && num >= 1) n = num;
    else if (HOURUNIT[unit]) n = num * 60 / MIN_PER_TRACK;
    else if (MINUNIT[unit] && num >= 5) n = num / MIN_PER_TRACK;
    if (!n) continue;
    for (var j = i; j <= i + skip; j++) used[j] = true;
    out.n = Math.max(5, Math.min(200, Math.round(n)));
    out.found.push({k: 'length', t: tk.slice(i, i + skip + 1).join(' ')});
  }
  if (spans.length) {
    var lo2 = spans.some(function(s){ return !s[0]; }) ? 0 : Math.min.apply(null, spans.map(function(s){ return s[0]; }));
    var hi2 = spans.some(function(s){ return !s[1]; }) ? 0 : Math.max.apply(null, spans.map(function(s){ return s[1]; }));
    out.years = [lo2, hi2];
  }
}

/* text -> {crit (as moodmix.parse returns it), found: [{k, t}], skipped: [{t, why: 'neg'|'missing'}], unknown: [words]}
   vocab: {genres: [names as in the library], styles: [style names], bpm: true if tempo data exists} */
function parse(text, vocab) {
  vocab = vocab || {};
  var genres = (vocab.genres || []).filter(function(g){ var n = norm(g); return n.length >= 2 && !NO_GENRE[n]; });
  var styles = vocab.styles || [];
  var wd = words(String(text || '').replace(/(\d{4})\s*[-–]\s*(\d{4})/g, '$1 bis $2'));
  var tk = wd.tk.slice(0, 60);
  var used = tk.map(function(){ return false; });
  var out = {found: [], skipped: [], n: 0, years: null, bpm: null};
  readNumbers(tk, used, out);

  /* the fixed words plus every genre and style name of the library; longer phrases first */
  var pats = fixedPatterns().slice();
  genres.concat(styles).forEach(function(n){ pats.push({p: compilePat(n), e: {t: [n]}, kind: 'concept', lib: true}); });
  /* the whole Discogs style tree: the library's genre or style of that name if there is one, else the Discogs style of the tracks */
  var dsHave = {};
  (vocab.ds || []).forEach(function(n){ dsHave[norm(n)] = n; });
  discogs.NAMES.forEach(function(n){
    if (DS_SKIP[norm(n)]) return;
    pats.push({p: compilePat(n), e: {t: [n], ds: true}, kind: 'concept', lib: true});
    if (norm(n).indexOf(' ') > 0) pats.push({p: compilePat(norm(n).replace(/ /g, '')), e: {t: [n], ds: true}, kind: 'concept', lib: true});   /* "Synthpop", "Hardbop" */
  });
  pats = pats.filter(function(x){ return x.p.length; });
  /* longer phrases first; with equal length the fixed words before the library's names (sort is not stable in Node 8) */
  function len(x) { return x.p.map(function(y){ return y.s; }).join(' ').length; }
  pats.forEach(function(x, i){ x.o = x.lib ? 1e6 + i : i; });
  pats.sort(function(a, b){ return b.p.length - a.p.length || len(b) - len(a) || a.o - b.o; });

  var hits = [], viaPrefix = {};
  pats.forEach(function(x){
    for (var i = 0; i < tk.length; i++) {
      if (!matchAt(tk, used, i, x.p)) continue;
      for (var j = i; j < i + x.p.length; j++) used[j] = true;
      if (x.p.length === 1 && x.p[0].pre && tk[i] !== x.p[0].s) viaPrefix[i] = true;   /* "kuschel*" took "Kuscheljazz" */
      hits.push({at: i, len: x.p.length, x: x, t: wd.orig.slice(i, i + x.p.length).filter(function(w, k, a){ return a.indexOf(w) === k; }).join(' '), neg: negation(tk, used, i)});
    }
  });
  hits.sort(function(a, b){ return a.at - b.at; });

  var moods = [], sitMoods = [], energy = [], sitEnergy = [], disc = null, bpm = out.bpm, gOut = [], sOut = [], dsOut = [], dspOut = [], fxOut = [];
  var fxHave = {};
  (vocab.fx || []).forEach(function(f){ fxHave[f] = true; });
  function addAll(list, add) { (add || []).forEach(function(m){ if (list.indexOf(m) < 0) list.push(m); }); }
  var modifiers = [];                                     /* adjectives that only describe the next genre: listed as not understood */
  /* "ohne Klassik", "kein Metal", "keine traurigen Lieder", "kein Klavier": into the lists of what must not be in the mix */
  var xg = [], xs = [], xds = [], xfx = [], xm = [], lOut = [], xl = [];
  var POS = {g: gOut, s: sOut, ds: dsOut, fx: fxOut}, NOT = {g: xg, s: xs, ds: xds, fx: xfx};
  hits.forEach(function(h, hi){
    var e = h.x.e, to = h.neg ? NOT : POS, kx = h.neg ? 'not' : null;
    if (h.x.kind === 'combo') {
      if (e.all) {                                        /* every style of the branch that the library has */
        var dsA = [], sA = [];
        e.pick.forEach(function(pk){
          if (pk.ds && dsHave[norm(pk.ds)]) addAll(dsA, [dsHave[norm(pk.ds)].toLowerCase()]);
          else if (pk.style) addAll(sA, lookup(styles, [pk.style]));
        });
        if (dsA.length || sA.length) {
          addAll(to.ds, dsA); addAll(to.s, sA);
          out.found.push({k: kx || (dsA.length ? 'dstyle' : 'style'), t: h.t});
          return;
        }
      }
      for (var pi = 0; pi < e.pick.length; pi++) {
        var pk = e.pick[pi], got = null, k = null;
        if (pk.ds && dsHave[norm(pk.ds)]) { got = [dsHave[norm(pk.ds)].toLowerCase()]; k = 'dstyle'; addAll(to.ds, got); }
        else if (pk.style && (got = lookup(styles, [pk.style])).length) { k = 'style'; addAll(to.s, got); }
        else if (pk.genre && (got = lookup(genres, [pk.genre])).length) { k = 'genre'; addAll(to.g, got.map(function(x){ return x.toLowerCase(); })); }
        else got = null;
        if (!got) continue;
        out.found.push({k: kx || k, t: h.t});
        if (h.neg) return;
        if (e.fx && fxHave[e.fx]) { addAll(fxOut, [e.fx]); out.found.push({k: 'feature', t: h.t}); }   /* "zeitgenössische Klaviermusik" */
        var pref = e.prefer && dsHave[norm(e.prefer)];
        if (pref) { addAll(dspOut, [pref.toLowerCase()]); out.found.push({k: 'dstyle', t: h.t}); }
        if ((pk.wide || (e.prefer && !pref)) && h.len > 1) modifiers.push(wd.orig[h.at]);   /* "symphonischer" without Symphonic Rock: listed as not understood */
        return;
      }
      out.skipped.push({t: h.t, why: 'missing'});
      return;
    }
    if (h.x.kind === 'concept' && e.adj && !h.neg) {
      var nx = hits[hi + 1];
      if (nx && nx.at === h.at + h.len && (nx.x.kind === 'concept' || nx.x.kind === 'combo')) { modifiers.push(h.t); return; }
    }
    if (h.x.kind === 'concept') {
      if (e.fx && e.fxFirst && fxHave[e.fx]) { addAll(to.fx, [e.fx]); out.found.push({k: kx || 'feature', t: h.t}); return; }
      var g = lookup(genres, e.t);
      if (g.length) { addAll(to.g, g.map(function(x){ return x.toLowerCase(); })); out.found.push({k: kx || 'genre', t: h.t}); return; }
      var s = lookup(styles, e.t);
      if (s.length) { addAll(to.s, s); out.found.push({k: kx || 'style', t: h.t}); return; }
      var d = e.ds && dsHave[norm(e.t[0])];
      if (d) { addAll(to.ds, [d.toLowerCase()]); out.found.push({k: kx || 'dstyle', t: h.t}); return; }
      if (e.fx && fxHave[e.fx]) { addAll(to.fx, [e.fx]); out.found.push({k: kx || 'feature', t: h.t}); return; }
      if (!h.neg) out.skipped.push({t: h.t, why: 'missing'});     /* "kein Metal" without Metal in the library: nothing to leave out */
      return;
    }
    if (e.lang) { addAll(h.neg ? xl : lOut, [e.lang]); out.found.push({k: h.neg ? 'not' : 'lang', t: h.t}); return; }   /* "keine deutschen Titel" */
    if (e.fx && !e.opt) {
      /* "ohne Gesang" is a phrase of its own (instrumental); "kein Klavier" leaves piano out */
      if (fxHave[e.fx]) { addAll(to.fx, [e.fx]); out.found.push({k: kx || 'feature', t: h.t}); }
      else out.skipped.push({t: h.t, why: 'noaudio'});
      return;
    }
    if (e.fx && fxHave[e.fx] && !h.neg) addAll(fxOut, [e.fx]);   /* "Hintergrundmusik": energy, and background where analysed */
    if (h.neg) {
      /* "nicht zu laut", "nicht so wild" -> at most medium; "nicht zu ruhig" -> at least medium; "keine traurigen Lieder": cannot exclude */
      if (h.neg === 'too' && e.hi) { energy.push([1, 3]); out.found.push({k: 'energy', t: h.t}); return; }
      if (h.neg === 'too' && e.lo) { energy.push([3, 5]); out.found.push({k: 'energy', t: h.t}); return; }
      if (h.neg === 'neg' && e.hi) { energy.push([1, 3]); out.found.push({k: 'energy', t: h.t}); return; }     /* "nicht aggressiv" */
      if (h.neg === 'neg' && e.lo) { energy.push([3, 5]); out.found.push({k: 'energy', t: h.t}); return; }     /* "nicht ruhig" */
      if (h.neg === 'neg' && e.m && !e.sit) { addAll(xm, e.m.slice(0, 1)); out.found.push({k: 'not', t: h.t}); return; }   /* "keine traurigen Lieder" */
      out.skipped.push({t: h.t, why: 'neg'});
      return;
    }
    if (e.sit) { addAll(sitMoods, e.m); if (e.e) sitEnergy.push(e.e); out.found.push({k: 'situation', t: h.t}); return; }
    if (e.m) addAll(moods, e.m);
    if (e.e) energy.push(e.e);
    if (e.bpm && vocab.bpm && !bpm) bpm = e.bpm === 'slow' ? [0, BPM_SLOW] : [BPM_FAST, 0];
    if (typeof e.d === 'number') disc = e.d;
    out.found.push({k: e.m ? 'mood' : e.e ? 'energy' : 'discovery', t: h.t});
  });

  /* compound words ("Studiorock", "Deutschrock", "Kuscheljazz"): a word that ends in a genre of the library or of the
     genre names above counts as that genre */
  var tails = [];
  genres.forEach(function(g){ var n = norm(g); if (n.indexOf(' ') < 0 && n.length >= 3) tails.push({n: n, t: [g]}); });
  CONCEPTS.forEach(function(c){ c.t.forEach(function(x){ var n = norm(x); if (n.indexOf(' ') < 0 && n.length >= 3) tails.push({n: n, t: c.t}); }); });
  tk.forEach(function(t, i){
    if ((used[i] && !viaPrefix[i]) || t.length < 6) return;
    /* "Jazzmusik", "Rockplatten", "Soulnummern": a genre in front of a word for music */
    var head = /^(.{3,}?)(musik|music|songs|song|lieder|lied|stucke|stuck|sound|sounds|klange|nummern|platten|alben|titel|tracks)$/.exec(t);
    if (head && !used[i]) {
      for (var hk = 0; hk < tails.length; hk++) {
        if (tails[hk].n !== head[1]) continue;
        var hg = lookup(genres, tails[hk].t);
        if (!hg.length) continue;
        used[i] = true;
        var neg1 = i > 0 && NEG[tk[i - 1]];
        addAll(neg1 ? xg : gOut, hg.map(function(x){ return x.toLowerCase(); }));
        out.found.push({k: neg1 ? 'not' : 'genre', t: wd.orig[i]});
        return;
      }
    }
    for (var k = 0; k < tails.length; k++) {
      var tl = tails[k];
      if (t.length > tl.n.length + 2 && t.slice(-tl.n.length) === tl.n) {
        var g = lookup(genres, tl.t);
        if (!g.length) continue;
        used[i] = true;
        /* "kein Deutschrock": leaving out all rock would be too much */
        if (i > 0 && NEG[tk[i - 1]]) { out.skipped.push({t: wd.orig[i], why: 'neg'}); return; }
        addAll(gOut, g.map(function(x){ return x.toLowerCase(); }));
        out.found.push({k: 'genre', t: wd.orig[i]});
        return;
      }
    }
  });

  if (!moods.length) moods = sitMoods;
  if (!energy.length) energy = sitEnergy;
  /* several energy words: the range that covers them all */
  var emin = 1, emax = 5;
  if (energy.length) {
    emin = Math.min.apply(null, energy.map(function(r){ return r[0]; }));
    emax = Math.max.apply(null, energy.map(function(r){ return r[1]; }));
  }

  var unknown = modifiers.slice();
  tk.forEach(function(t, i){
    if (used[i] || FILLER[t] || t.length <= 2 || /^\d+$/.test(t) || unknown.indexOf(wd.orig[i]) >= 0) return;
    unknown.push(wd.orig[i]);      /* also after "ohne": "ohne Trompete" is not understood, so it is not left out */
  });

  return {
    crit: {maxd: 0, moods: moods.slice(0, MAX_MOODS), styles: sOut, genres: gOut, ds: dsOut, dsp: dspOut, fx: fxOut, xg: xg, xs: xs, xds: xds, xfx: xfx, xm: xm, lang: lOut, xl: xl, match: 'any', emin: emin, emax: emax,
           bmin: bpm ? bpm[0] : 0, bmax: bpm ? bpm[1] : 0, ymin: out.years ? out.years[0] : 0, ymax: out.years ? out.years[1] : 0,
           n: out.n || 50, disc: disc === null ? 0.5 : disc},
    found: out.found, skipped: out.skipped, unknown: unknown
  };
}

/* vocabulary of the library from the Mood Mix index (moodmix.index): genres as spelled in the tags, styles, tempo data */
function vocabOf(idx) {
  var g = {}, s = {}, ds = {}, fx = {}, bpm = false;
  (idx || []).forEach(function(x){
    if (x.it.ge) g[x.it.ge] = 1;
    (x.r.style || []).forEach(function(v){ s[v] = 1; });
    (x.r.ds || []).forEach(function(v){ ds[v] = 1; });
    (x.r.fx || []).forEach(function(v){ fx[v] = 1; });
    if (x.r.bpm) bpm = true;
  });
  return {genres: Object.keys(g), styles: Object.keys(s), ds: Object.keys(ds), fx: Object.keys(fx), bpm: bpm};
}

module.exports = {parse: parse, vocabOf: vocabOf, norm: norm};
