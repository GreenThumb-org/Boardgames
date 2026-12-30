// ThumbPhone – Curated German Prompt Pool & Smart Bot Doodler/Guesser

export const PROMPTS = [
  'Ein Pinguin beim Vorstellungsgespräch',
  'Ein Kaktus, der im Regen auf den Bus wartet',
  'Zwei Geister spielen Tischtennis',
  'Ein Astronaut brät Spiegeleier auf dem Mond',
  'Eine Katze als strenger Fahrlehrer',
  'Ein T-Rex versucht sein Bett zu machen',
  'Ein Schneemann macht Sommerurlaub am Strand',
  'Ein Hund mit Krone hält eine Pressekonferenz',
  'Ein Roboter gießt liebevoll einen Bonsai',
  'Eine Banane auf der Flucht vor einem Affen',
  'Ein Wikinger im Supermarkt an der Selbstbedienungskasse',
  'Ein Frosch als Dirigent eines großen Orchesters',
  'Ein Drache пустet Kerzen auf einer Geburtstagstorte aus',
  'Ein Faultier gewinnt den Marathon',
  'Ein Biber baut einen Staudamm aus Büchern',
  'Eine Eule trinkt viel zu viel Espresso',
  'Ein Oktopus spielt gleichzeitig Schlagzeug und Gitarre',
  'Ein Hai beim Zahnarzt',
  'Zwei Avocados machen ein Selfie',
  'Ein Ritter auf einem Einhorn im Stau',
  'Eine Schnecke mit Raketenantrieb',
  'Ein Bär versucht heimlich Honig zu stehlen',
  'Ein Alien versteht einen Regenschirm nicht',
  'Eine Kuh springt mit dem Fallschirm ab',
  'Ein Zauberer zieht ein Krokodil aus dem Hut',
  'Ein Toaster schießt Toast bis an die Zimmerdecke',
  'Ein Flamingo beim Ballettunterricht',
  'Eine Schildkröte auf einem Skateboard',
  'Ein Vampir hat Angst vor einer Knoblauchzehe',
  'Ein Pirat sucht seinen Schatz mit dem Metalldetektor',
  'Ein Igel in einem Luftballon-Laden',
  'Eine Giraffe schaut durch ein U-Boot-Periskop',
  'Ein Känguru verliert seinen Autoschlüssel im Beutel',
  'Eine Wolke hat schlechte Laune über nur einer Person',
  'Ein Hamster trainiert mit winzigen Hanteln',
  'Ein Yeti föhnt sich die Haare',
  'Eine Pizza wird von Ufos entführt',
  'Ein Elefant balanciert auf einem Gymnastikball',
  'Ein Detektiv untersucht einen angebissenen Keks',
  'Ein Waschbär wäscht seine Socken in der Waschmaschine',
  'Eine Ente im Anzug liest die Börsennachrichten',
  'Ein Krokodil benutzt Zahnseide',
  'Ein Kaktus möchte jemanden umarmen',
  'Ein Ninja rutscht auf einer Bananenschale aus',
  'Eine Maus angelt ein riesiges Stück Käse',
  'Ein Leuchtturm macht Disco-Licht',
  'Ein Koala schläft mitten beim Fallschirmspringen',
  'Ein Goldfisch steuert einen Mech-Anzug',
  'Ein Gespenst bleibt im Staubsauger stecken',
  'Zwei Pilze trinken Tee unter einem Blatt',
  'Ein Papagei hält Unterricht für Piraten',
  'Ein Chamäleon auf einem bunten Schachbrett',
  'Ein Dachs gräbt sich versehentlich ins Wohnzimmer',
  'Eine Möwe klaut ein ganzes Eis mit Waffel',
  'Ein Wal nimmt ein Schaumbad',
  'Ein Zaubertrank verwandelt den Koch in einen Brokkoli',
  'Ein Maulwurf mit riesiger Brille liest eine Schatzkarte',
  'Ein Lama mit Sonnenbrille fährt Cabrio',
  'Ein Eichhörnchen verteidigt seine Riesennuss',
  'Eine Biene tankt Blumennektar an einer Zapfsäule',
  'Ein Kraken sortiert Socken im Kleiderschrank',
  'Ein Eisbär baut einen Sandmann in der Wüste',
  'Ein Ritter kämpft gegen einen riesigen Ventilator',
  'Ein Huhn legt ein goldenes Überraschungsei'
].map(s => s.replace('пустet', 'pustet'));

export const BOT_NAMES = [
  'PinselBot', 'KritzelKI', 'KlecksMax', 'FarbFuchs',
  'SkizzenLeo', 'TinteMia', ' StrichTom', 'MalerMo',
  'DoodleEva', 'KrakelKai', 'PastellPia', 'BuntBen'
].map(s => s.trim());

export function randomPrompt(excludeSet = null) {
  const pool = excludeSet
    ? PROMPTS.filter(p => !excludeSet.has(p))
    : PROMPTS;
  const list = pool.length > 0 ? pool : PROMPTS;
  return list[Math.floor(Math.random() * list.length)];
}

/**
 * Generates a charming vector doodle (ops array in 800x500 space) for Bot players
 * based on keywords in the prompt so Bot games and 20-bot stress tests look genuinely fun!
 */
export function generateBotDrawingOps(promptText = '') {
  const text = String(promptText || '').toLowerCase();
  const ops = [];

  // Sky / ground / room subtle backdrop
  if (/strand|meer|wal|hai|fisch|boot|leuchtturm|insel/.test(text)) {
    ops.push({ t: 'bg', c: '#eef8ff' });
    ops.push({ t: 'rect', c: '#7dd3fc', w: 4, f: 1, x1: 0, y1: 350, x2: 800, y2: 500 });
    ops.push({ t: 'ellipse', c: '#fbbf24', w: 4, f: 1, x1: 650, y1: 36, x2: 740, y2: 126 });
  } else if (/mond|ufo|alien|astronaut|raum/.test(text)) {
    ops.push({ t: 'bg', c: '#141e30' });
    ops.push({ t: 'ellipse', c: '#cbd5e1', w: 4, f: 1, x1: 80, y1: 360, x2: 720, y2: 540 });
    ops.push({ t: 'ellipse', c: '#fde047', w: 3, f: 1, x1: 110, y1: 60, x2: 134, y2: 84 });
    ops.push({ t: 'ellipse', c: '#fde047', w: 3, f: 1, x1: 620, y1: 90, x2: 638, y2: 108 });
  } else {
    ops.push({ t: 'bg', c: '#fbfcf8' });
    ops.push({ t: 'line', c: '#86efac', w: 18, x1: 40, y1: 420, x2: 760, y2: 420 });
  }

  // Subject doodle
  if (/kaktus|pflanze|bonsai|brokkoli|baum/.test(text)) {
    // Cute cactus in pot
    ops.push({ t: 'rect', c: '#c2410c', w: 4, f: 1, x1: 330, y1: 330, x2: 470, y2: 420 });
    ops.push({ t: 'ellipse', c: '#16a34a', w: 5, f: 1, x1: 350, y1: 150, x2: 450, y2: 345 });
    ops.push({ t: 'path', c: '#16a34a', w: 26, pts: [350, 250, 300, 245, 300, 190] });
    ops.push({ t: 'path', c: '#16a34a', w: 26, pts: [450, 230, 500, 225, 500, 170] });
    // Eyes & smile
    ops.push({ t: 'ellipse', c: '#111827', w: 3, f: 1, x1: 376, y1: 205, x2: 388, y2: 217 });
    ops.push({ t: 'ellipse', c: '#111827', w: 3, f: 1, x1: 412, y1: 205, x2: 424, y2: 217 });
    ops.push({ t: 'path', c: '#111827', w: 4, pts: [384, 236, 400, 248, 416, 236] });
  } else if (/katze|hund|bär|maus|hamster|tier|fuchs|waschbär/.test(text)) {
    // Cute animal character
    ops.push({ t: 'ellipse', c: '#d97706', w: 4, f: 1, x1: 330, y1: 250, x2: 470, y2: 415 });
    ops.push({ t: 'ellipse', c: '#f59e0b', w: 4, f: 1, x1: 335, y1: 135, x2: 465, y2: 265 });
    ops.push({ t: 'path', c: '#d97706', w: 18, pts: [348, 150, 336, 102, 376, 136] });
    ops.push({ t: 'path', c: '#d97706', w: 18, pts: [452, 150, 464, 102, 424, 136] });
    ops.push({ t: 'ellipse', c: '#111827', w: 3, f: 1, x1: 370, y1: 184, x2: 384, y2: 198 });
    ops.push({ t: 'ellipse', c: '#111827', w: 3, f: 1, x1: 416, y1: 184, x2: 430, y2: 198 });
    ops.push({ t: 'ellipse', c: '#7c2d12', w: 3, f: 1, x1: 393, y1: 206, x2: 407, y2: 218 });
  } else if (/pizza|keks|banane|käse|eis|toast|torte|avocado/.test(text)) {
    // Happy food character
    ops.push({ t: 'ellipse', c: '#facc15', w: 5, f: 1, x1: 280, y1: 150, x2: 520, y2: 390 });
    ops.push({ t: 'ellipse', c: '#ef4444', w: 3, f: 1, x1: 330, y1: 200, x2: 365, y2: 235 });
    ops.push({ t: 'ellipse', c: '#ef4444', w: 3, f: 1, x1: 435, y1: 215, x2: 470, y2: 250 });
    ops.push({ t: 'ellipse', c: '#ef4444', w: 3, f: 1, x1: 380, y1: 310, x2: 418, y2: 348 });
    ops.push({ t: 'ellipse', c: '#111827', w: 4, f: 1, x1: 365, y1: 255, x2: 380, y2: 270 });
    ops.push({ t: 'ellipse', c: '#111827', w: 4, f: 1, x1: 420, y1: 255, x2: 435, y2: 270 });
    ops.push({ t: 'path', c: '#111827', w: 5, pts: [375, 290, 400, 306, 425, 290] });
  } else {
    // Expressive stick-figure character + prop
    const shirt = ['#ef4444', '#3b82f6', '#10b981', '#8b5cf6', '#f97316'][text.length % 5];
    ops.push({ t: 'ellipse', c: '#fde68a', w: 4, f: 1, x1: 355, y1: 120, x2: 445, y2: 210 });
    ops.push({ t: 'rect', c: shirt, w: 4, f: 1, x1: 362, y1: 212, x2: 438, y2: 325 });
    ops.push({ t: 'line', c: '#1e293b', w: 10, x1: 378, y1: 325, x2: 356, y2: 415 });
    ops.push({ t: 'line', c: '#1e293b', w: 10, x1: 422, y1: 325, x2: 444, y2: 415 });
    ops.push({ t: 'line', c: shirt, w: 10, x1: 362, y1: 232, x2: 304, y2: 185 });
    ops.push({ t: 'line', c: shirt, w: 10, x1: 438, y1: 232, x2: 500, y2: 205 });
    ops.push({ t: 'ellipse', c: '#111827', w: 3, f: 1, x1: 380, y1: 155, x2: 391, y2: 166 });
    ops.push({ t: 'ellipse', c: '#111827', w: 3, f: 1, x1: 410, y1: 155, x2: 421, y2: 166 });
    ops.push({ t: 'path', c: '#111827', w: 4, pts: [385, 184, 400, 195, 415, 184] });
    // Mystery prop next to figure
    ops.push({ t: 'rect', c: '#f59e0b', w: 4, f: 1, x1: 510, y1: 245, x2: 590, y2: 320 });
    ops.push({ t: 'path', c: '#ef4444', w: 5, pts: [530, 230, 550, 195, 570, 230] });
  }

  return ops;
}

const FUNNY_BOT_GUESSES = [
  'Jemand steht ratlos neben einer gelben Kiste',
  'Ein fröhlicher Kaktus im Blumentopf',
  'Eine sehr überraschte Pizza mit Gesicht',
  'Ein kleines Tier mit spitzen Ohren auf der Wiese',
  'Urlaub am Meer bei Sonnenschein',
  'Mission auf dem Mond im Weltall',
  'Ein wilder Tanzwettbewerb im Park',
  'Geheimagent bei einer streng geheimen Aufgabe',
  'Frühstück läuft komplett aus dem Ruder',
  'Ein stolzer Champion nach dem großen Sieg'
];

export function generateBotGuess(drawingEntry) {
  const ops = drawingEntry && Array.isArray(drawingEntry.ops) ? drawingEntry.ops : [];
  const bg = ops.find(o => o.t === 'bg');
  if (bg && bg.c === '#141e30') return 'Abenteuer auf dem Mond im Weltall';
  if (bg && bg.c === '#eef8ff') return 'Sommertag am Meer mit Sonne';
  const hasGreenOval = ops.some(o => o.t === 'ellipse' && o.c === '#16a34a');
  if (hasGreenOval) return 'Ein gut gelaunter Kaktus im Blumentopf';
  const hasYellowCircle = ops.some(o => o.t === 'ellipse' && o.c === '#facc15');
  if (hasYellowCircle) return 'Eine lachende Pizza mit Salami';
  const hasOrangeHead = ops.some(o => o.t === 'ellipse' && o.c === '#f59e0b');
  if (hasOrangeHead) return 'Ein niedliches Haustier auf dem Rasen';
  return FUNNY_BOT_GUESSES[Math.floor(Math.random() * FUNNY_BOT_GUESSES.length)];
}
