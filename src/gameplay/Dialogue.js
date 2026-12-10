import { rng, dampAngle } from '../core/utils.js';
import { CITY_MAX, BEACH, BAY } from '../world/CityLayout.js';

/*
 * Conversations with pedestrians. Every line is written out in advance – nothing is generated,
 * nothing is sent anywhere. A pedestrian gets a small "persona" (name, job, mood) when it appears;
 * the lines are chosen from it, from the place, the weather, the time of day and from what the
 * player is doing (wanted level, pistol in hand, injured).
 */

const pick = (r, a) => a[Math.floor(r() * a.length) % a.length];

const NAMES_F = ['Lena', 'Mia', 'Sofia', 'Emma', 'Hannah', 'Nora', 'Elif', 'Aylin', 'Maja', 'Clara', 'Jana', 'Paula', 'Zoe', 'Luisa', 'Marta', 'Ines', 'Yara', 'Carla', 'Rosa', 'Nadia', 'Greta', 'Frieda', 'Selin', 'Amira', 'Vivien'];
const NAMES_M = ['Jonas', 'Luca', 'Leon', 'Felix', 'Noah', 'Elias', 'Paul', 'Ben', 'Mateo', 'Emil', 'Tim', 'David', 'Can', 'Milan', 'Oskar', 'Rafael', 'Theo', 'Marco', 'Samir', 'Jan', 'Nico', 'Kofi', 'Hugo', 'Anton', 'Yusuf'];

/** [male title, female title, what they say about it] */
const JOBS = [
  ['Kellner', 'Kellnerin', ['Ich arbeite in einem Café am Ocean Drive. Gutes Trinkgeld, aber abends tun mir die Füße weh.', 'Ich arbeite in einer Strandbar. Im Sommer schlafe ich praktisch nie.']],
  ['Taxifahrer', 'Taxifahrerin', ['Ich kenne jede Abkürzung in Port Solana – und jeden Stau.', 'Zwölf Stunden am Tag im Auto. Und trotzdem fahren alle anderen schlechter als ich.']],
  ['Programmierer', 'Programmiererin', ['Ich schreibe Software für ein Start-up in Downtown. Meistens repariere ich Fehler, die ich selbst eingebaut habe.', 'Ich programmiere Apps. Wenn dein Handy abstürzt – vielleicht war ich das. Sorry.']],
  ['Krankenpfleger', 'Krankenpflegerin', ['Nachtschicht im Krankenhaus. Fahr bitte vorsichtig, ich sehe jeden Tag die Folgen.', 'Ich arbeite im Krankenhaus. Gerade komme ich aus einer Doppelschicht.']],
  ['Hafenarbeiter', 'Hafenarbeiterin', ['Ich arbeite unten im Port District. Container, Kräne und ziemlich freche Möwen.', 'Wenn morgens die großen Schiffe einlaufen, bebt der ganze Kai.']],
  ['Student', 'Studentin', ['Ich studiere Architektur. Diese Stadt ist für mich ein riesiges Lehrbuch.', 'Ich studiere Meeresbiologie. Die Bucht hier ist voller Leben, glaub mir.']],
  ['Musiker', 'Musikerin', ['Ich mache Musik. Vielleicht hörst du mich ja irgendwann mal im Radio.', 'Ich spiele Gitarre in einer Band. Freitags treten wir in einer Bar am Strand auf.']],
  ['Koch', 'Köchin', ['Ich koche in einem Fischrestaurant an der Bucht. Der beste Tintenfisch der Stadt, ehrlich.', 'In einer Großküche. Heute schon dreihundert Portionen Nudeln gemacht.']],
  ['Mechaniker', 'Mechanikerin', ['Ich schraube in einer Werkstatt. Wenn dein Auto komisch klingt: Es ist kaputt.', 'Die Hälfte meiner Kunden hatte einen „kleinen Parkrempler“. Mit 120.']],
  ['Fotograf', 'Fotografin', ['Ich fotografiere die Skyline. Zum Sonnenuntergang leuchten die Neonlichter am schönsten.', 'Ich mache Fotos für Reisemagazine. Port Solana sieht auf Bildern immer aus wie ein Traum.']],
  ['Rentner', 'Rentnerin', ['Ich gehe spazieren und schaue zu, wie sich alle anderen stressen.', 'Endlich Zeit für alles! Ich füttere Tauben und beschwere mich über den Verkehr.']],
  ['Pilot', 'Pilotin', ['Ich fliege für eine Airline vom Flughafen im Westen. Heute habe ich frei.', 'Also beruflich. Privat fahre ich lieber Fahrrad, das ist entspannter.']],
  ['Bäcker', 'Bäckerin', ['Um vier Uhr morgens ist die Stadt noch ganz still, das liebe ich.', 'Ich habe eine kleine Bäckerei in Little Palms. Die Zimtschnecken sind legendär.']],
  ['Lehrer', 'Lehrerin', ['Ich unterrichte an einer Schule in Little Palms. Die Kinder sind laut, aber großartig.', 'Lehramt, Mathe und Sport. Ja, ich bin beliebt. Manchmal.']],
  ['Content Creator', 'Content Creatorin', ['Ich mache Videos. Darf ich dich filmen? Nein? Schade.', 'Ich teste Streetfood und poste das. Mein Magen hat schon alles gesehen.']],
  ['Polizist', 'Polizistin', ['Heute aber nicht im Dienst. Benimm dich trotzdem, ja?', 'Und nein, ich verrate dir nicht, wo die Blitzer stehen.']],
  ['Rettungsschwimmer', 'Rettungsschwimmerin', ['Ich passe an der Solana Beach auf die Leute im Wasser auf. Die Strömung unterschätzen fast alle.', 'Sonnenbrand ist hier die häufigste Verletzung.']],
  ['Busfahrer', 'Busfahrerin', ['Linie 4, quer durch Midtown. Ich kenne jedes Schlagloch persönlich.', 'Und ja: Ich sehe dich, wenn du hinterherrennst.']],
];
const TOURIST = ['Tourist', 'Touristin'];

const MOODS = ['friendly', 'friendly', 'grumpy', 'shy', 'chatty', 'chatty', 'tourist'];

/** Creates the persona of a pedestrian (called every time one appears on the street). */
export function makePersona(seed, female) {
  const r = rng(seed);
  const mood = pick(r, MOODS);
  const job = mood === 'tourist' ? null : pick(r, JOBS);
  return {
    seed, female, mood,
    name: pick(r, female ? NAMES_F : NAMES_M),
    title: job ? job[female ? 1 : 0] : TOURIST[female ? 1 : 0],
    jobLine: job ? pick(r, job[2]) : null,
    pitch: (female ? 1.12 : 0.86) + (r() - 0.5) * 0.18,
    rate: mood === 'chatty' ? 1.1 : mood === 'shy' || mood === 'grumpy' ? 0.95 : 1.02,
    giveChance: { friendly: 0.45, chatty: 0.35, tourist: 0.5, shy: 0.25, grumpy: 0.05 }[mood],
    asked: new Set(), talked: 0, left: false,
  };
}

const GREET = {
  friendly: ['Hey! Schöner Tag, oder?', 'Hallo! Kann ich dir irgendwie helfen?', 'Na, alles klar bei dir?', 'Hi! Du siehst aus, als hättest du eine Frage.'],
  grumpy: ['Was ist?', 'Ja? Ich hab’s eilig.', 'Wenn du mir was verkaufen willst: kein Interesse.', 'Hm. Was willst du?'],
  shy: ['Oh … äh, hallo.', 'Ja? Meinst du mich?', 'Ähm, hi …'],
  chatty: ['Hallo, hallo! Endlich bleibt mal jemand stehen!', 'Hey! Ich wollte gerade sowieso mit irgendwem reden.', 'Na, auch unterwegs? Frag mich ruhig was, ich weiß alles über diese Stadt!'],
  tourist: ['Entschuldigung, wohnst du hier? Ich bin nur zu Besuch!', 'Hallo! Ich glaube, ich habe mich ein bisschen verlaufen.', 'Oh, hallo! Ist das hier immer so voll?'],
};
const AGAIN = {
  friendly: ['Ach, du schon wieder! Was gibt’s?', 'Hallo nochmal!'],
  grumpy: ['Du schon wieder? Na super.', 'Wir haben doch gerade erst geredet.'],
  shy: ['Oh … du nochmal. Hallo.'],
  chatty: ['Da bist du ja wieder! Ich hab noch so viel zu erzählen!'],
  tourist: ['Hallo nochmal! Ich habe mich immer noch verlaufen.'],
};

const DISTRICT_REMARK = {
  'Solana Beach': ['Ich liebe es hier am Meer.', 'Riechst du das? Salzwasser und Sonnencreme.'],
  'Ocean Drive': ['Der Ocean Drive ist die schönste Straße der Stadt.', 'Hier fahren abends immer die lautesten Autos vorbei.'],
  'Downtown Solana': ['Hier in Downtown ist immer was los.', 'Die Hochhäuser hier – nachts leuchten die wie Weihnachtsbäume.'],
  Midtown: ['Midtown: nicht schick, nicht hässlich, einfach Midtown.', 'In Midtown gibt’s die besten Imbissbuden.'],
  'Little Palms': ['Little Palms ist ruhig. Meistens jedenfalls.', 'Hier in Little Palms kennt jeder jeden.'],
  'Bayfront Park': ['Der Park ist der schönste Ort der Stadt, finde ich.', 'Hier im Park kann man endlich mal durchatmen.'],
  'Port District': ['Hier im Hafen ist es laut, aber ehrlich.', 'Am Hafen riecht’s nach Diesel und Fisch. Ich mag das irgendwie.'],
  Bayside: ['Von hier sieht man die ganze Bucht.', 'Die Bay Bridge sieht von hier unten riesig aus.'],
  'North Hills': ['Hier oben in den Hügeln ist es so still.', 'Die Luft hier oben ist viel besser als in der Stadt.'],
  Airport: ['Hier donnern die ganze Zeit die Flugzeuge drüber.'],
};

const HOW = {
  friendly: ['Mir geht’s richtig gut, danke! Und dir?', 'Bestens! Ich habe heute frei.', 'Gut! Der Kaffee heute Morgen war genau richtig stark.'],
  friendlySun: ['Super! Die Sonne scheint, was will man mehr?'],
  friendlyRain: ['Trotz Regen gut! Ich mag das Geräusch auf den Dächern.'],
  grumpy: ['Wie soll’s mir schon gehen? Die Miete steigt, das Gehalt nicht.', 'Frag lieber nicht.', 'Mir wurde letzte Woche das Auto geklaut. Rate mal, wie’s mir geht.', 'Ich stand eine Stunde im Stau. Das sagt alles.'],
  shy: ['Ganz gut, glaube ich. Danke.', 'Äh … okay. Ein bisschen müde.', 'Gut, danke. Ist nett, dass du fragst.'],
  chatty: ['Ach, gut! Meine Schwester heiratet nächsten Monat, die halbe Familie wohnt bei mir, und mein Hund hat gestern meinen Schuh gefressen. Also eigentlich super!', 'Super! Ich habe heute schon drei Leute kennengelernt. Du bist Nummer vier!', 'Prima! Ich habe gerade im Radio mein Lieblingslied gehört. Zweimal!'],
  tourist: ['Fantastisch! Hier ist alles so groß und bunt.', 'Super, nur meine Füße tun weh. Ich bin heute zwanzig Kilometer gelaufen.', 'Toll! Ich habe schon dreihundert Fotos gemacht.'],
};
const HOW_POSITIVE = { friendly: true, chatty: true, tourist: true, shy: true, grumpy: false };

/** Real hints about the game, told as city gossip. */
const NEWS = [
  'Im Port District gibt’s eine Lackiererei, „Pastel Paint & Go“. Wenn die Polizei dich sucht: neue Farbe, und keiner erkennt dich mehr. Kostet aber 250 Dollar.',
  'Überall in der Stadt sind Neon-Flamingos versteckt. Für jeden gibt’s 500 Dollar, sagt man. Fünfundzwanzig sollen es sein!',
  'Auf der Karte siehst du blaue Punkte – da starten Straßenrennen. Mit Auto hinstellen und los.',
  'Wer schnelles Geld braucht, macht Kurierjobs. Die orangen Punkte auf der Karte.',
  'Wenn man mit dem Auto lange genug durch die Luft fliegt, zahlt irgendwer eine Stunt-Prämie. Frag mich nicht, wer.',
  'Hinter der Bay Bridge geht’s rauf in die North Hills. Ganz oben ist ein Aussichtspunkt mit Blick über die ganze Stadt.',
  'Westlich der Bucht gibt’s jetzt eine zweite Brücke, die Harbor Arch Bridge. Ein riesiger Bogen!',
  'Am Flughafen im Westen ist die Landebahn fast zwei Kilometer lang. Da kann man richtig Gas geben … also, theoretisch.',
  'In der Garage kann man sich Autos kaufen und sie jederzeit wieder hinstellen lassen. Taste G, sagt mein Neffe.',
  'Manchmal liegt einfach Geld auf dem Gehweg. Grüne Bündel. Ich finde nie welche.',
  'Nachts sind die Straßen wie leer gefegt. Perfekt, um die Stadt mit dem Auto zu erkunden.',
  'Wenn’s regnet, wird die Straße richtig rutschig. Fahr dann lieber langsamer.',
  'Die Polizei ist hier ziemlich schnell. Wer Ärger macht, hat sie in Sekunden am Hals.',
  'Fast jedes Haus hat eine Tür, in die man reingehen kann. Einfach mal davor stellen.',
  'Wusstest du, dass man in Port Solana ganze Geschäfte kaufen kann? Die bringen jede Stunde Geld ein. Die gelben Quadrate auf der Karte!',
  'Die Sunset Shack am Strand macht die besten Fisch-Tacos. Und wer genug Geld hat, kann die ganze Bar kaufen.',
  'Bei Coast Customs im Hafen tunen sie dir den Motor. Danach zieht selbst eine alte Limousine richtig los.',
  'Ein eigenes Zuhause lohnt sich: Solana Immobilien in Downtown verkauft Wohnungen – sogar eine Strandvilla.',
  'Im Radio laufen mehrere Sender. Im Auto einfach weiterschalten, bis was Gutes kommt.',
];

/** Places a pedestrian can recommend; the player can have them put on the map (GPS). */
const PLACES = [
  { id: 'beach', name: 'Solana Beach', line: 'Geh zur Solana Beach im Osten! Weißer Sand, Palmen und abends ein irrer Sonnenuntergang.', at: (g, p) => [BEACH.shoreX - 20, Math.max(-420, Math.min(420, p.z))] },
  { id: 'lookout', name: 'Aussichtspunkt North Hills', line: 'Fahr über die Bay Bridge hoch in die North Hills. Vom Aussichtspunkt siehst du die ganze Stadt.', at: () => [0, -1962], via: [[0, BAY.wallZ + 20], [0, -1300]] },
  { id: 'park', name: 'Bayfront Park', line: 'Der Bayfront Park ist super zum Abschalten. Bäume, Wiese, keine Autos.', at: (g, p) => blockOf(g, 'park', p) },
  { id: 'downtown', name: 'Downtown Solana', line: 'Downtown musst du nachts sehen, wenn die Hochhäuser leuchten.', at: (g, p) => blockOf(g, 'downtown', p) },
  { id: 'paint', name: 'Pastel Paint & Go', line: 'Die Lackiererei im Port District. Die machen dir jedes Auto neu – und die Polizei verliert dich aus den Augen.', at: (g) => [g.missions.paintShop.x, g.missions.paintShop.z] },
  { id: 'airport', name: 'Flughafen', line: 'Der Flughafen im Westen! Ich schaue da gern den Flugzeugen beim Starten zu.', at: () => [-1180, 600] },
  { id: 'arch', name: 'Harbor Arch Bridge', line: 'Die Harbor Arch Bridge im Westen. Fahr mal bei Sonnenuntergang drüber.', at: () => [-880, BAY.wallZ - 40], via: [[-560, BAY.wallZ + 20]] },
  { id: 'bar', name: 'Sunset Shack', line: 'Die Sunset Shack, die Strandbar gleich südlich vom Ocean Drive! Cocktails, Tacos und Blick aufs Meer.', at: () => [614, 4] },
  { id: 'ocean', name: 'Ocean Drive', line: 'Der Ocean Drive am Meer. Die Promenade ist perfekt für einen Spaziergang.', at: (g, p) => [CITY_MAX + 4, Math.max(-500, Math.min(500, p.z))] },
];
function blockOf(g, district, p) {
  let best = null, bd = Infinity;
  for (const b of g.city.layout.blocks) if (b.district === district) { const d = Math.hypot(b.cx - p.x, b.cz - p.z); if (d < bd) { bd = d; best = b; } }
  return best ? [best.cx, best.z1 + 2] : [0, 0];
}

const COMPLIMENT_REPLY = {
  friendly: ['Oh, danke! Das ist lieb von dir.', 'Danke! Du hast meinen Tag gerettet.'],
  grumpy: ['… Danke. Glaube ich.', 'Hm. Na gut. Danke.'],
  shy: ['Oh! Äh … danke. Wirklich.', '*wird rot* Danke …'],
  chatty: ['Danke! Das habe ich im Ausverkauf gefunden, stell dir vor, nur zwölf Dollar!', 'Oh, danke! Willst du wissen, wo ich das herhabe? Natürlich willst du das!'],
  tourist: ['Danke! Habe ich mir extra für den Urlaub gekauft.'],
};
const INSULT_REPLY = {
  friendly: ['Wow. Okay. Dir auch noch einen schönen Tag.', 'Das war jetzt echt nicht nett.'],
  grumpy: ['Sag mal, geht’s noch? Verschwinde!', 'Schau du mal in den Spiegel!'],
  shy: ['Oh … okay. Ich geh dann mal.', 'Das … das war gemein.'],
  chatty: ['Also das muss ich mir nicht anhören! Und ich wollte dir noch so viel erzählen!'],
  tourist: ['Na toll. Und ich dachte, die Leute hier sind nett.'],
};
const MONEY_YES = ['Na gut, hier. Kauf dir was Schönes.', 'Okay, ein paar Dollar kann ich entbehren.', 'Hier, nimm. Heute bin ich großzügig.'];
const MONEY_NO = {
  friendly: ['Tut mir leid, ich habe selbst kaum was dabei.', 'Sorry, ich zahle nur noch mit Karte.'],
  grumpy: ['Geld? Von mir? Bestimmt nicht.', 'Such dir einen Job!'],
  shy: ['Äh … ich habe leider nichts dabei. Sorry.'],
  chatty: ['Ach, wenn ich Geld hätte! Ich erzähl dir mal, was mich letzten Monat die Autoreparatur gekostet hat …'],
  tourist: ['Ich habe nur Reiseschecks, sorry!'],
};
const BYE = {
  friendly: ['Mach’s gut! Pass auf dich auf.', 'Tschüss! War nett, mit dir zu reden.', 'Bis dann! Schönen Tag noch.'],
  grumpy: ['Endlich.', 'Ja, ja. Tschüss.'],
  shy: ['Tschüss … war nett.', 'Bis dann.'],
  chatty: ['Schon? Na gut. Wenn du mich wiedersiehst, erzähl ich dir den Rest!', 'Tschüss! Komm jederzeit wieder vorbei!'],
  tourist: ['Danke für alles! Tschüss!', 'Ciao! Ich muss noch zum Strand!'],
};
const BUSY = ['So, ich muss jetzt aber wirklich weiter. Tschüss!', 'Oh, so spät schon? Ich muss los!', 'Okay, ich muss weiter. Mach’s gut!'];

const SCARED_GUN = ['Wow, wow! Nimm die Waffe runter! Ich will keinen Ärger!', 'Bitte tu mir nichts!', 'Hilfe! Der hat eine Waffe!'];
const SCARED_WANTED = ['Dich suchen sie doch überall! Lass mich da raus!', 'Bleib weg von mir! Die Polizei ist hinter dir her!', 'Ich habe nichts gesehen, okay? Gar nichts!'];
const HURT = ['Du siehst ja ganz schön mitgenommen aus! Iss lieber was.', 'Meine Güte, du siehst übel aus. Alles okay?'];
const WANTED_LOW = ['Moment … dich haben sie doch eben im Polizeifunk erwähnt. Na gut, aber mach schnell.', 'Du siehst aus, als wärst du auf der Flucht. Was willst du?'];

/** Short lines when the player walks or runs right past someone (subtitle only, no menu). */
export const AMBIENT = {
  bump: ['Hey, pass doch auf!', 'Au! Kannst du nicht gucken?', 'Langsam!', 'Mensch, nicht so stürmisch!'],
  hello: ['Hallo!', 'Schönen Tag noch!', 'Guten Tag!', 'Na?', 'Hi!'],
};

/** All topics the player can bring up, in the order they are offered. */
const TOPICS = [
  { id: 'how', label: 'Wie geht’s dir?' },
  { id: 'job', label: 'Was machst du so beruflich?' },
  { id: 'news', label: 'Was gibt’s Neues in der Stadt?' },
  { id: 'place', label: 'Kannst du mir einen Ort empfehlen?' },
  { id: 'compliment', label: 'Cooles Outfit übrigens!' },
  { id: 'money', label: 'Hast du ein paar Dollar übrig?' },
  { id: 'insult', label: 'Du siehst echt komisch aus.' },
];

/** Speech output with the voices of the browser / operating system (offline, no AI, no costs). */
class Voice {
  constructor(settings) {
    this.settings = settings; this.ok = typeof window !== 'undefined' && 'speechSynthesis' in window;
    this.voices = [];
    if (!this.ok) return;
    const load = () => { this.voices = speechSynthesis.getVoices().filter((v) => /^de(-|_|$)/i.test(v.lang)); };
    load(); speechSynthesis.addEventListener?.('voiceschanged', load);
  }
  /** iOS only allows speech that starts inside a tap: call once from a user gesture. */
  unlock() {
    if (!this.ok || this._unlocked) return; this._unlocked = true;
    try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch { /* ignore */ }
  }
  _voice(p) {
    if (!this.voices.length) return null;
    const fem = /anna|petra|helena|katja|marlene|vicki|hedda|sabine|google deutsch|female|frau|amala|seraphina|katja|louisa/i;
    const male = /markus|yannick|hans|stefan|martin|viktor|conrad|killian|male|mann|reed|eddy|rocko|grandpa/i;
    const list = this.voices.filter((v) => (p.female ? fem : male).test(v.name));
    const from = list.length ? list : this.voices;
    return from[p.seed % from.length];
  }
  say(text, p, vol = 1) {
    if (!this.ok || !this.settings.get('pedVoices')) return;
    const s = this.settings;
    const v = vol * (s.get('masterVolume') ?? 0.8) * (s.get('sfxVolume') ?? 0.9);
    if (v < 0.02) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text.replace(/\*[^*]*\*/g, ''));
      u.lang = 'de-DE'; const voice = this._voice(p); if (voice) u.voice = voice;
      u.pitch = Math.max(0.5, Math.min(1.6, p.pitch)); u.rate = p.rate; u.volume = Math.min(1, v * 1.15);
      speechSynthesis.speak(u);
    } catch { /* speech not available */ }
  }
  stop() { if (this.ok) try { speechSynthesis.cancel(); } catch { /* ignore */ } }
}

/** Conversation controller: hint, menu, pedestrian behaviour and the subtitle for short remarks. */
export class Dialogue {
  constructor(game) {
    this.game = game; this.r = rng(4242);
    this.voice = new Voice(game.settings);
    this.ped = null; this.sel = 0; this.opts = []; this.closeT = 0;
    this._newsOrder = NEWS.map((_, i) => i).sort(() => this.r() - 0.5); this._newsI = 0;
    this._ambientT = 6;
    const el = this.el = document.createElement('div');
    el.id = 'talk'; el.className = 'hidden interactive';
    el.innerHTML = '<div class="who"><b class="nm"></b><span class="job"></span></div><div class="line"></div><div class="opts"></div><div class="foot">Zahl oder Klick wählen · <kbd>Esc</kbd> beenden</div>';
    document.getElementById('ui-root').appendChild(el);
    this.sub = document.createElement('div'); this.sub.id = 'say'; this.sub.className = 'hidden';
    document.getElementById('ui-root').appendChild(this.sub);
    el.querySelector('.opts').addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) this.choose(+b.dataset.i); });
    this._onKey = (e) => {
      if (!this.ped) return;
      e.stopPropagation(); e.preventDefault();
      if (e.repeat) return; // the E key that opened the conversation is still held down
      const k = e.code;
      if (/^(Digit|Numpad)[1-9]$/.test(k)) this.choose(+k.slice(-1) - 1);
      else if (k === 'ArrowDown' || k === 'KeyS') this._move(1);
      else if (k === 'ArrowUp' || k === 'KeyW') this._move(-1);
      else if (k === 'Enter' || k === 'Space' || k === 'KeyE' || k === 'KeyF') this.choose(this.sel);
      else if (k === 'Escape') this.end();
    };
  }

  get open() { return !!this.ped; }

  /** The pedestrian the player could talk to right now (close and in front of them), or null. */
  target() {
    const g = this.game, p = g.player;
    if (this.ped || p.vehicle || p.ragdoll || p.dead || p.swimming || g.plane || p.flying) return null;
    const hx = Math.sin(p.heading), hz = Math.cos(p.heading);
    let best = null, bs = Infinity;
    for (const ped of g.peds.active) {
      if (ped.ragdoll || ped.flee > 0 || !ped.persona || ped.persona.left || (ped.crossing && !ped.crossing.waiting)) continue;
      const dx = ped.x - p.position.x, dz = ped.z - p.position.z, d = Math.hypot(dx, dz);
      if (d > 3.2 || Math.abs(ped.y - p.position.y) > 1.2) continue;
      const front = (dx * hx + dz * hz) / (d || 1);
      if (front < -0.2 && d > 1.4) continue; // behind the player: only when standing right next to them
      const s = d - front * 0.8;
      if (s < bs) { bs = s; best = ped; }
    }
    return best;
  }

  hint(ped) { return `<kbd>E</kbd> Ansprechen · <b>${ped.persona.name}</b>`; }

  start(ped) {
    const g = this.game, P = ped.persona, r = this.r;
    const pl = g.player.position;
    // scared away: a pistol in hand, or a high wanted level – just a shout, no conversation
    const gun = g.combat?.weapon === 1, wanted = g.police.wanted;
    if (gun || wanted >= 3) {
      this.remark(ped, pick(r, gun ? SCARED_GUN : SCARED_WANTED));
      ped.flee = 6 + r() * 3; ped.panicFrom = pl.clone(); P.left = true;
      return;
    }
    if (P.mood === 'grumpy' && P.talked >= 2) { this.remark(ped, 'Nein. Ich rede nicht mehr mit dir.'); ped.anim.play('headShake', 0.3); ped.gestureT = 2; return; }
    this.ped = ped; this.turns = 0; this.sel = 0;
    ped.talking = { x: pl.x, z: pl.z }; ped.gestureT = 0; ped.anim.play('idle', 0.35);
    // what they say first
    let line;
    if (P.talked) line = pick(r, AGAIN[P.mood]);
    else if (g.player.health < 35) line = pick(r, HURT);
    else if (wanted > 0) line = pick(r, WANTED_LOW);
    else {
      line = pick(r, GREET[P.mood]);
      const extra = this._context();
      if (extra && r() < 0.55) line += ' ' + extra;
    }
    P.talked++;
    // freeze the player and give the mouse back for clicking
    g.input.enabled = false; g.input.keys.clear(); g.input.touch.move.x = 0; g.input.touch.move.y = 0;
    g._ignoreUnlock = true; g.input.unlock(); g.touch?.show(false);
    addEventListener('keydown', this._onKey, true);
    this.el.querySelector('.nm').textContent = P.name;
    this.el.querySelector('.job').textContent = P.title;
    this.el.querySelector('.foot').style.display = document.body.classList.contains('touch-on') ? 'none' : '';
    this.el.classList.remove('hidden');
    this.sub.classList.add('hidden');
    this._say(line);
    this._offer();
    g.audio.play('ui');
  }

  _context() {
    const g = this.game, r = this.r, h = g.sky.hour, p = g.player.position;
    const opts = [];
    if (g._raining) opts.push(pick(r, ['Dieser Regen hört heute gar nicht mehr auf.', 'Und ich habe natürlich keinen Schirm dabei.']));
    if (h >= 22 || h < 5) opts.push(pick(r, ['Ganz schön spät noch unterwegs, was?', 'Nachts sieht die Stadt mit den Neonlichtern ganz anders aus.']));
    else if (h >= 5 && h < 9) opts.push(pick(r, ['So früh und schon so viel Verkehr.', 'Ich brauche dringend einen Kaffee.']));
    else if (h >= 18 && h < 21) opts.push('Gleich geht die Sonne unter. Die beste Zeit des Tages.');
    const d = DISTRICT_REMARK[g.city.layout.districtAt(p.x, p.z)];
    if (d) opts.push(pick(r, d), pick(r, d));
    return opts.length ? pick(r, opts) : null;
  }

  _say(text) {
    const P = this.ped.persona;
    const line = this.el.querySelector('.line');
    line.textContent = text;
    line.classList.remove('in'); void line.offsetWidth; line.classList.add('in');
    this.voice.say(text, P);
  }

  _offer(final = false) {
    const P = this.ped.persona;
    const box = this.el.querySelector('.opts');
    if (final) { this.opts = [{ id: 'close', label: 'Weiter' }]; }
    else {
      const left = TOPICS.filter((t) => !P.asked.has(t.id));
      this.opts = [...left.slice(0, 4), { id: 'bye', label: 'Tschüss!' }];
    }
    this.sel = 0;
    box.innerHTML = this.opts.map((o, i) => `<button data-i="${i}" class="${i === this.sel ? 'sel' : ''}"><kbd>${i + 1}</kbd>${o.label}</button>`).join('');
  }

  _move(d) {
    if (!this.opts.length) return;
    this.sel = (this.sel + d + this.opts.length) % this.opts.length;
    this.el.querySelectorAll('.opts button').forEach((b, i) => b.classList.toggle('sel', i === this.sel));
  }

  _gesture(ok) { const ped = this.ped; ped.anim.play(ok ? 'agree' : 'headShake', 0.3); ped.gestureT = 2.2; }

  choose(i) {
    const o = this.opts[i]; if (!o || !this.ped) return;
    const g = this.game, ped = this.ped, P = ped.persona, r = this.r;
    if (o.id === 'close') { this.end(); return; }
    g.audio.play('ui');
    P.asked.add(o.id); this.turns++;
    let reply, ok = true, ends = false;
    switch (o.id) {
      case 'how': {
        const sunny = !g._raining && g.sky.hour > 7 && g.sky.hour < 19;
        const pool = P.mood === 'friendly' ? [...HOW.friendly, ...(g._raining ? HOW.friendlyRain : sunny ? HOW.friendlySun : [])] : HOW[P.mood];
        reply = pick(r, pool); ok = HOW_POSITIVE[P.mood];
        break;
      }
      case 'job':
        reply = P.mood === 'tourist' ? pick(r, ['Ich bin im Urlaub! Zwei Wochen Port Solana, endlich.', 'Gar nichts – ich habe Urlaub! Gestern war ich am Strand, morgen will ich in die Hügel.'])
          : P.mood === 'grumpy' ? `${P.title}. ${P.jobLine} Zufrieden?`
            : P.mood === 'shy' ? `Ich bin ${P.title} … ${P.jobLine}`
              : `Ich bin ${P.title}! ${P.jobLine}`;
        break;
      case 'news': {
        const n = NEWS[this._newsOrder[this._newsI++ % NEWS.length]];
        reply = P.mood === 'grumpy' ? 'Neues? Hm. ' + n : P.mood === 'shy' ? 'Äh … also ich habe gehört: ' + n : P.mood === 'tourist' ? 'Ich bin ja neu hier, aber im Hotel hieß es: ' + n : 'Hast du schon gehört? ' + n;
        break;
      }
      case 'place': {
        const p = g.player.position;
        const choice = pick(r, PLACES.filter((pl) => pl.id !== this._lastPlace));
        this._lastPlace = choice.id;
        reply = choice.line + ' Ich zeig’s dir auf der Karte.';
        const [x, z] = choice.at(g, p);
        g.missions.setWaypoint(x, z, choice.name, choice.via);
        g.hud.notify(`Ziel auf der Karte: <b>${choice.name}</b>`);
        break;
      }
      case 'compliment': reply = pick(r, COMPLIMENT_REPLY[P.mood]); ok = true; break;
      case 'money': {
        if (r() < P.giveChance && !P.gave) {
          const amt = 5 + Math.floor(r() * 5) * 5; P.gave = true;
          reply = pick(r, MONEY_YES); g.addMoney(amt); g.audio.play('cash'); g.hud.notify(`+$${amt} von ${P.name}`, 1800);
        } else { reply = pick(r, MONEY_NO[P.mood]); ok = false; }
        break;
      }
      case 'insult': reply = pick(r, INSULT_REPLY[P.mood]); ok = false; ends = true; P.left = P.mood === 'grumpy' || P.mood === 'shy'; break;
      case 'bye': reply = pick(r, BYE[P.mood]); ends = true; break;
      default: break;
    }
    if (!ends && (this.turns >= 5 || (P.mood === 'grumpy' && this.turns >= 3))) { reply += ' ' + pick(r, BUSY); ends = true; }
    this._gesture(ok);
    this._say(reply);
    if (ends) { this._offer(true); this.closeT = Math.max(3.5, reply.length * 0.06); }
    else this._offer();
  }

  /** Ends the conversation (and lets the pedestrian walk on). */
  end() {
    const g = this.game, ped = this.ped; if (!ped) return;
    this.ped = null; this.closeT = 0;
    removeEventListener('keydown', this._onKey, true);
    this.el.classList.add('hidden');
    ped.talking = null;
    if (ped.persona.left && !ped.ragdoll) { ped.dir *= -1; ped.speed = Math.min(1.9, ped.speed * 1.3); }
    ped.gestureT = 0; ped.anim.play('walk', 0.4);
    g.input.enabled = true; g.input.keys.clear();
    setTimeout(() => { g._ignoreUnlock = false; }, 300);
    if (g.mode === 'playing') { g.input.lock(); g.touch?.show(true); }
  }

  /** A one-line subtitle above the HUD (does not stop the player). */
  remark(ped, text, vol = 1) {
    const P = ped.persona;
    this.sub.innerHTML = `<b>${P.name}:</b> `; this.sub.appendChild(document.createTextNode(text));
    this.sub.classList.remove('hidden', 'in'); void this.sub.offsetWidth; this.sub.classList.add('in');
    clearTimeout(this._subT); this._subT = setTimeout(() => this.sub.classList.add('hidden'), 2600 + text.length * 30);
    this.voice.say(text, P, vol);
  }

  update(dt) {
    const g = this.game, p = g.player;
    const ped = this.ped;
    if (ped) {
      // the conversation breaks off when something happens
      const far = Math.hypot(ped.x - p.position.x, ped.z - p.position.z) > 5;
      if (g.mode !== 'playing' || ped.ragdoll || p.vehicle || p.ragdoll || p.dead || far || !g.peds.active.includes(ped)) { this.voice.stop(); this.end(); return; }
      if (ped.flee > 0) { const P = ped.persona; this.end(); this.remark(ped, 'Oh nein! Weg hier!'); P.left = true; return; }
      // both face each other
      p.heading = dampAngle(p.heading, Math.atan2(ped.x - p.position.x, ped.z - p.position.z), 8, dt);
      ped.talking.x = p.position.x; ped.talking.z = p.position.z;
      // camera a little to the side, so both faces are in the picture above the dialogue box
      const cr = g.cameraRig, toPed = Math.atan2(ped.x - p.position.x, ped.z - p.position.z);
      cr.yaw = dampAngle(cr.yaw, toPed + (cr.fpActive ? 0 : 0.62), 3, dt); cr.pitch += ((cr.fpActive ? 0.08 : 0.1) - cr.pitch) * Math.min(1, dt * 3); // ego view: look the person in the face
      this._pad();
      if (this.closeT > 0 && (this.closeT -= dt) <= 0) this.end();
      return;
    }
    // short remarks when the player brushes past someone on foot
    this._ambientT -= dt;
    if (this._ambientT > 0 || p.vehicle || p.ragdoll || p.dead || g.plane) return;
    const sp = Math.hypot(p.velocity.x, p.velocity.z);
    for (const o of g.peds.active) {
      if (o.ragdoll || o.flee > 0 || !o.persona || o.talking) continue;
      const d = Math.hypot(o.x - p.position.x, o.z - p.position.z);
      if (d > 1.5) continue;
      if (sp > 5.5) { this.remark(o, pick(this.r, AMBIENT.bump), 0.8); this._ambientT = 12; return; }
      if (sp > 0.5 && this.r() < 0.35 && o.persona.mood !== 'grumpy') { this.remark(o, pick(this.r, AMBIENT.hello), 0.6); this._ambientT = 25; return; }
      this._ambientT = 4; return;
    }
  }

  /** Gamepad: D-pad up/down, A choose, B end. */
  _pad() {
    const p = this.game.input._pad?.(); if (!p) return;
    const prev = this._padPrev || [];
    const hit = (i) => !!p.buttons[i]?.pressed && !prev[i];
    if (hit(12)) this._move(-1); if (hit(13)) this._move(1);
    if (hit(0)) this.choose(this.sel); else if (hit(1)) this.end();
    this._padPrev = p.buttons.map((b) => b.pressed);
  }
}
