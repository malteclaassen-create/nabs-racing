// ---------------------------------------------------------------------------
// The world Road to F1 begins in (lib/roadToF1.js): the Formula 1 grid of 2027,
// the junior teams and the names of drivers who do not exist yet. The numbers
// are our own guess from how 2026 ended. Everything that happens after is made
// up by the game.
// ---------------------------------------------------------------------------

export const FIRST_YEAR = 2027;

// `trait`: the driving style the car likes.
export const F1_TEAMS = [
  { id: "mercedes", name: "Mercedes", color: "#27F4D2", car: 95, trait: "technical" },
  { id: "ferrari", name: "Ferrari", color: "#E8002D", car: 91, trait: "aggressive" },
  { id: "redbull", name: "Red Bull", color: "#3671C6", car: 90, trait: "aggressive" },
  { id: "mclaren", name: "McLaren", color: "#FF8000", car: 90, trait: "consistent" },
  { id: "racingbulls", name: "Racing Bulls", color: "#6692FF", car: 81, trait: "aggressive" },
  { id: "alpine", name: "Alpine", color: "#0093CC", car: 80, trait: "consistent" },
  { id: "haas", name: "Haas", color: "#B6BABD", car: 75, trait: "aggressive" },
  { id: "audi", name: "Audi", color: "#C0392B", car: 75, trait: "technical" },
  { id: "williams", name: "Williams", color: "#1868DB", car: 73, trait: "consistent" },
  { id: "aston", name: "Aston Martin", color: "#229971", car: 71, trait: "technical" },
  { id: "cadillac", name: "Cadillac", color: "#A2A9B0", car: 67, trait: "consistent" },
];

// name, country, born, team, rating, how good they can get, titles so far
export const F1_DRIVERS = [
  ["K. Antonelli", "it", 2006, "mercedes", 94, 97, 1],
  ["G. Russell", "gb", 1998, "mercedes", 91, 92, 0],
  ["L. Hamilton", "gb", 1985, "ferrari", 89, 89, 7],
  ["C. Leclerc", "mc", 1997, "ferrari", 92, 93, 0],
  ["M. Verstappen", "nl", 1997, "redbull", 96, 97, 4],
  ["I. Hadjar", "fr", 2004, "redbull", 86, 92, 0],
  ["L. Norris", "gb", 1999, "mclaren", 92, 94, 1],
  ["O. Piastri", "au", 2001, "mclaren", 90, 94, 0],
  ["L. Lawson", "nz", 2002, "racingbulls", 84, 88, 0],
  ["A. Lindblad", "gb", 2007, "racingbulls", 83, 91, 0],
  ["P. Gasly", "fr", 1996, "alpine", 86, 87, 0],
  ["F. Colapinto", "ar", 2003, "alpine", 82, 87, 0],
  ["O. Bearman", "gb", 2005, "haas", 85, 92, 0],
  ["R. Câmara", "br", 2005, "haas", 81, 89, 0],
  ["N. Hülkenberg", "de", 1987, "audi", 83, 83, 0],
  ["G. Bortoleto", "br", 2004, "audi", 84, 91, 0],
  ["C. Sainz", "es", 1994, "williams", 88, 88, 0],
  ["A. Albon", "th", 1996, "williams", 86, 87, 0],
  ["F. Alonso", "es", 1981, "aston", 87, 87, 2],
  ["L. Stroll", "ca", 1998, "aston", 80, 81, 0],
  ["S. Pérez", "mx", 1990, "cadillac", 82, 82, 0],
  ["V. Bottas", "fi", 1989, "cadillac", 82, 82, 0],
];

// Who else is on the list of titles, for the record to beat.
export const PAST_TITLES = [["M. Schumacher", "de", 7], ["J. M. Fangio", "ar", 5], ["A. Prost", "fr", 4], ["S. Vettel", "de", 4]];

// The junior series, bottom to top. `level`: how good the field is.
export const SERIES = {
  kart: { name: "Karting", rounds: 8, field: 20, level: 50, teams: ["Tony Kart", "CRG", "Birel ART", "Kart Republic", "Parolin", "Sodikart"] },
  f4: { name: "Formula 4", rounds: 14, field: 20, level: 58, teams: ["Prema F4", "US Racing", "Van Amersfoort F4", "Jenzer", "R-ace GP", "MP Motorsport F4"] },
  f3: { name: "Formula 3", rounds: 18, field: 22, level: 66, teams: ["Prema F3", "Trident", "Campos F3", "ART F3", "Hitech F3", "Rodin F3"] },
  f2: { name: "Formula 2", rounds: 24, field: 22, level: 74, teams: ["Invicta", "Campos", "Prema", "ART", "DAMS", "MP Motorsport", "Hitech", "Rodin"] },
  f1: { name: "Formula 1", rounds: 24, field: 22, level: 86, teams: [] },
};

// Where the junior series go, two races a visit. Karts have a track of their own.
export const JUNIOR_CALENDAR = {
  f4: [["Most", "cz", "Most"], ["Mugello", "it", "Mugello"], ["Zandvoort", "nl", "Zandvoort"], ["Hockenheim", "de", "Hockenheim"], ["Spielberg", "at", "RedBullRing"], ["Imola", "it", "Imola"], ["Monza", "it", "Monza"]],
  f3: [["Bahrain", "bh", "Bahrain"], ["Imola", "it", "Imola"], ["Monaco", "mc", "Monaco"], ["Barcelona", "es", "Barcelona"], ["Spielberg", "at", "RedBullRing"], ["Silverstone", "gb", "Silverstone"], ["Budapest", "hu", "Hungaroring"], ["Spa", "be", "Spa"], ["Monza", "it", "Monza"]],
  f2: [["Bahrain", "bh", "Bahrain"], ["Jeddah", "sa", "Jeddah"], ["Imola", "it", "Imola"], ["Monaco", "mc", "Monaco"], ["Barcelona", "es", "Barcelona"], ["Spielberg", "at", "RedBullRing"], ["Silverstone", "gb", "Silverstone"], ["Spa", "be", "Spa"], ["Monza", "it", "Monza"], ["Baku", "az", "Baku"], ["Losail", "qa", "Losail"], ["Abu Dhabi", "ae", "YasMarina"]],
};

// The Grands Prix: name, country, and the outline in circuitOutlines.json.
export const CALENDAR = [
  ["Australia", "au", "Melbourne"], ["China", "cn", "Shanghai"], ["Japan", "jp", "Suzuka"], ["Bahrain", "bh", "Bahrain"], ["Saudi Arabia", "sa", "Jeddah"], ["Miami", "us", "Miami"],
  ["Canada", "ca", "Montreal"], ["Monaco", "mc", "Monaco"], ["Barcelona", "es", "Barcelona"], ["Austria", "at", "RedBullRing"], ["Britain", "gb", "Silverstone"], ["Belgium", "be", "Spa"],
  ["Hungary", "hu", "Hungaroring"], ["Portugal", "pt", "Portimao"], ["Italy", "it", "Monza"], ["Madrid", "es", "Madrid"], ["Azerbaijan", "az", "Baku"], ["Singapore", "sg", "Singapore"],
  ["Austin", "us", "COTA"], ["Mexico", "mx", "Mexico"], ["Brazil", "br", "Interlagos"], ["Las Vegas", "us", "LasVegas"], ["Qatar", "qa", "Losail"], ["Abu Dhabi", "ae", "YasMarina"],
];

// Invented drivers: a country and surnames from there.
export const NEW_NAMES = [
  ["gb", "Ashdown", "Whitlock", "Pemberly", "Hartwood"], ["de", "Lindemuth", "Brackmann", "Oberried"], ["it", "Vallegra", "Montresi", "Carubini"],
  ["fr", "Delacourbe", "Marchenoir", "Villedieu"], ["es", "Arrebola", "Montaner", "Quiroga"], ["br", "Tavarela", "Nogueiro", "Bastini"],
  ["nl", "Van der Kroon", "Hoogveld", "Terbrugge"], ["fi", "Koskivaara", "Lehtoranta"], ["se", "Lundgrav", "Ekholmen"], ["dk", "Vestergren", "Skovlund"],
  ["us", "Calloway", "Redfern", "Stanridge"], ["ca", "Beauchesne", "Mackintyre"], ["mx", "Olvera", "Zaragosa"], ["ar", "Iturralde", "Pereyro"],
  ["jp", "Hoshikawa", "Minazuki", "Tachihara"], ["cn", "Shen", "Luo"], ["au", "Kingswell", "Brannock"], ["nz", "Tamihana", "Fairburn"],
  ["be", "Van Hoeck", "Delvigne"], ["at", "Steinbacher", "Hofleitner"], ["ch", "Zurbrugg", "Amstad"], ["pl", "Zawistow", "Krasnik"],
  ["in", "Raghavan", "Deshmane"], ["no", "Solbakk", "Fjeldstad"], ["cz", "Hradecky", "Vojtal"], ["th", "Suwannarat"], ["za", "Viljoenberg"], ["ie", "Kilbrannan"],
];
