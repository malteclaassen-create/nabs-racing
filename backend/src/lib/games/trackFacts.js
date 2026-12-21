// ---------------------------------------------------------------------------
// Real-world facts about the circuits the site knows (keys of
// frontend/src/data/circuits.js), for the "Guess the track" clues and a few
// trivia questions. Only what is well known is filled in: a circuit with no
// number of turns simply skips that clue. Lengths are the current Grand Prix
// layout (or the layout most raced) and are shown rounded, "about 5.8 km".
//
//   km       lap length
//   turns    corners on that layout, as officially numbered
//   opened   the year the circuit first held a race
//   corners  names people know it by
// ---------------------------------------------------------------------------
export const TRACK_FACTS = {
  Melbourne: { km: 5.278, turns: 14, opened: 1953, corners: [] },
  Mugello: { km: 5.245, turns: 15, opened: 1974, corners: ["San Donato", "Arrabbiata", "Casanova-Savelli", "Bucine"] },
  Most: { km: 4.212, opened: 1983, corners: [] },
  Bahrain: { km: 5.412, turns: 15, opened: 2004, corners: [] },
  Monza: { km: 5.793, turns: 11, opened: 1922, corners: ["Parabolica", "Lesmo", "Ascari", "Variante della Roggia"] },
  Jeddah: { km: 6.174, turns: 27, opened: 2021, corners: [] },
  Nurburgring: { km: 5.148, opened: 1984, corners: ["Mercedes Arena", "Schumacher S"] },
  Spa: { km: 7.004, turns: 19, opened: 1921, corners: ["Eau Rouge", "Raidillon", "Pouhon", "Blanchimont", "La Source"] },
  Imola: { km: 4.909, turns: 19, opened: 1953, corners: ["Tamburello", "Tosa", "Piratella", "Acque Minerali", "Rivazza"] },
  Turkey: { km: 5.338, turns: 14, opened: 2005, corners: ["Turn 8"] },
  COTA: { km: 5.513, turns: 20, opened: 2012, corners: [] },
  Interlagos: { km: 4.309, turns: 15, opened: 1940, corners: ["S do Senna", "Descida do Lago", "Ferradura", "Junção"] },
  RedBullRing: { km: 4.318, turns: 10, opened: 1969, corners: ["Remus", "Rindt"] },
  Baku: { km: 6.003, turns: 20, opened: 2016, corners: ["Castle section"] },
  Barcelona: { km: 4.657, turns: 14, opened: 1991, corners: ["Elf", "Repsol", "Campsa", "La Caixa"] },
  Montreal: { km: 4.361, turns: 14, opened: 1978, corners: ["Wall of Champions", "L'Epingle"] },
  Monaco: { km: 3.337, turns: 19, opened: 1929, corners: ["Sainte Dévote", "Casino", "Mirabeau", "Tabac", "Rascasse", "Swimming Pool"] },
  MagnyCours: { km: 4.411, turns: 17, opened: 1960, corners: ["Adelaide", "Estoril", "Lycée", "Château d'Eau"] },
  PaulRicard: { km: 5.842, turns: 15, opened: 1970, corners: ["Mistral Straight", "Signes", "Beausset"] },
  Zandvoort: { km: 4.259, turns: 14, opened: 1948, corners: ["Tarzan", "Hugenholtz", "Scheivlak", "Arie Luyendyk"] },
  Hockenheim: { km: 4.574, turns: 17, opened: 1932, corners: ["Motodrom", "Sachs"] },
  Hungaroring: { km: 4.381, turns: 14, opened: 1986, corners: [] },
  Silverstone: { km: 5.891, turns: 18, opened: 1948, corners: ["Copse", "Maggotts", "Becketts", "Chapel", "Stowe", "Luffield"] },
  Suzuka: { km: 5.807, turns: 18, opened: 1962, corners: ["130R", "Spoon", "Degner", "Esses"] },
  Sepang: { km: 5.543, turns: 15, opened: 1999, corners: [] },
  Singapore: { km: 4.94, turns: 19, opened: 2008, corners: [] },
  Shanghai: { km: 5.451, turns: 16, opened: 2004, corners: [] },
  Sochi: { km: 5.848, turns: 18, opened: 2014, corners: [] },
  Kyalami: { opened: 1961, corners: ["Crowthorne", "Sunset"] },
  Miami: { km: 5.412, turns: 19, opened: 2022, corners: [] },
  LasVegas: { km: 6.201, turns: 17, opened: 2023, corners: [] },
  Indianapolis: { opened: 1909, corners: [] },
  WatkinsGlen: { opened: 1956, corners: ["The Boot", "The Esses"] },
  Mexico: { km: 4.304, turns: 17, opened: 1959, corners: ["Peraltada", "Foro Sol"] },
  Losail: { km: 5.419, turns: 16, opened: 2004, corners: [] },
  YasMarina: { km: 5.281, turns: 16, opened: 2009, corners: [] },
  Portimao: { km: 4.653, turns: 15, opened: 2008, corners: [] },
  Estoril: { km: 4.182, turns: 13, opened: 1972, corners: ["Parabólica Ayrton Senna"] },
  BuenosAires: { opened: 1952, corners: [] },
  Jacarepagua: { corners: [] },
  Madrid: { corners: [] },
  Fuji: { km: 4.563, turns: 16, corners: [] },
  RoadAmerica: { km: 6.515, turns: 14, opened: 1955, corners: ["The Kink", "Canada Corner"] },
  Zolder: { opened: 1963, corners: [] },
  Bathurst: { km: 6.213, turns: 23, opened: 1938, corners: ["Conrod Straight", "Skyline", "The Dipper", "Forrest's Elbow", "Hell Corner"] },
  LeMans: { km: 13.626, turns: 38, opened: 1923, corners: ["Mulsanne Straight", "Tertre Rouge", "Arnage", "Porsche Curves"] },
  Daytona: { opened: 1959, corners: [] },
  Poznan: { opened: 1977, corners: [] },
  Talladega: { opened: 1969, corners: [] },
};
