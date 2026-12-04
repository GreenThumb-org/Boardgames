// Deterministic Alea PRNG (inspired by Johannes Baagøe's Alea algorithm)
// Produces identical sequences across all browsers and multiplayer clients for a given seed.

function masher() {
  let n = 0xefc8249d;
  return function mash(data) {
    const str = String(data);
    for (let i = 0; i < str.length; i++) {
      n += str.charCodeAt(i);
      let h = 0.02519603282416938 * n;
      n = h >>> 0;
      h -= n;
      h *= n;
      n = h >>> 0;
      h -= n;
      n += h * 0x100000000;
    }
    return (n >>> 0) * 2.3283064365386963e-10;
  };
}

export function createAlea(seed = 'slowroads') {
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let c = 1;

  const mash = masher();
  s0 = mash(' ');
  s1 = mash(' ');
  s2 = mash(' ');

  s0 -= mash(seed);
  if (s0 < 0) s0 += 1;
  s1 -= mash(seed);
  if (s1 < 0) s1 += 1;
  s2 -= mash(seed);
  if (s2 < 0) s2 += 1;

  const random = function () {
    const t = 2091639 * s0 + c * 2.3283064365386963e-10;
    s0 = s1;
    s1 = s2;
    c = t | 0;
    s2 = t - c;
    return s2;
  };

  random.range = function (min, max) {
    return min + random() * (max - min);
  };

  random.int = function (min, max) {
    return Math.floor(min + random() * (max - min + 1));
  };

  return random;
}

export function hash2D(ix, iz, seedInt = 1337) {
  let h = (ix * 374761393 + iz * 668265263 + seedInt * 1442695041) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}
