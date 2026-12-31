// The game's tracks and cars by name, and the small helpers that draw them: one copy for the main page
// (main.js, room.js) and the tournament page (cup.js, cup.html), which loads nothing else of the site.
// the game's driving assists: the setting's key (lobby.mjs) and its name, in the order of a lap's bits (laps.mjs as)
export const ASSISTS = [['aBrake', 'Braking assist'], ['aCollision', 'Collision recovery'], ['aTraction', 'Traction assist'], ['aLine', 'Best line'], ['aNav', 'Navigator']];
export const TRACKS = ['Hometown', 'Redrock Ridge', 'Atlantica', 'Rocky Pass', 'Country Woods', 'Lost Canyons', 'Aquatica', 'The Summit', 'Empire City'];
// a usual lap on each track in seconds (the middle one of this site's lap records), for how long a race takes
export const LAP_SECS = [92, 151, 146, 179, 166, 180, 174, 215, 132];
export const CARS = {
  '456g': 'Ferrari 456M GT', amd7: 'Aston Martin DB7', corv: 'Chevrolet Corvette', cout: 'Lamborghini Countach', diab: 'Lamborghini Diablo SV',
  elni: 'El Niño', f355: 'Ferrari 355 F1 Spider', ffal: 'Ford Falcon GT', fm50: 'Ferrari 550 Maranello', hgts: 'HSV VT GTS', jxjr: 'Jaguar XJR-15',
  jxk8: 'Jaguar XK8', jxkr: 'Jaguar XKR', knoc: 'Knockout', lcop: 'Pursuit Diablo SV', lstm: 'Lister Storm', merc: 'Mercedes CLK-GTR',
  peln: 'Pursuit El Niño', scig: 'Italdesign Scighera', sl60: 'Mercedes SL600', sr42: 'Spectre R42', vcop: 'Pursuit Corvette', walm: "'98 Indy 500 Pace Car",
  // the cheat cars, by their codes (lobby.mjs CHEAT_CARS)
  go00: 'Mercedes-Benz SL 500 (R129)', go01: 'Mazda MX-5 (NA)', go02: 'Toyota Land Cruiser', go03: 'Mercedes-Benz Unimog',
  go04: 'BMW 5 Series (E34)', go05: "Plymouth HEMI 'Cuda", go06: 'Pickup Truck (1998)', go07: 'Jeep Grand Cherokee',
  go08: 'Van (1998)', go09: 'Ford Mustang Convertible', go10: 'Chevrolet C20 (Gen. 1)', go11: 'Land Rover Discovery',
  go12: 'GMC B-Series School Bus', go13: 'Chevrolet Caprice (Taxi)', go14: 'Chevrolet G30', go15: 'Volvo 850',
  go16: 'Audi 100 quattro', go17: 'Ford Crown Victoria (Police)', go18: 'Eagle Talon (Police)', go19: 'Ford EL Falcon (Police)',
  go20: 'Land Rover Discovery (Police)',
};
// the race cars' classes, as the game has them (laps.mjs CAR_CLASS): for lists without the game's files
export const CLASS_CARS = { A: 'diab elni fm50 jxjr lcop lstm merc peln scig', B: '456g corv cout f355 sr42 vcop walm', C: 'amd7 ffal hgts jxk8 jxkr sl60' };
export const trackName = (t) => TRACKS[t] || `Track ${t + 1}`;
export const carName = (c) => CARS[c] || String(c || '').toUpperCase();
// a time in the game's 1/64 s
export const clock = (t) => `${Math.floor(t / 3840)}:${String(Math.floor(t / 64) % 60).padStart(2, '0')}.${String(Math.floor((t % 64) * 100 / 64)).padStart(2, '0')}`;
export const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
// a player's country (two letters, from the server: Cloudflare's guess by address) as its flag,
// the country's name on hover; null when unknown
const regionName = (() => { try { const d = new Intl.DisplayNames(['en'], { type: 'region' }); return (c) => { try { return d.of(c) || c; } catch { return c; } }; } catch { return (c) => c; } })();
export function flag(cc) {
  if (!/^[A-Z]{2}$/.test(cc || '')) return null;
  const name = regionName(cc);
  return el('span', { className: 'flag', role: 'img', ariaLabel: name, title: name, textContent: String.fromCodePoint(...[...cc].map((ch) => 0x1f1a5 + ch.charCodeAt(0))) });
}
// a name with its flag in front
export const flagged = (name, cc, props = {}) => el('span', props, ...[flag(cc), name].filter(Boolean));
