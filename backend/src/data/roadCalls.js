// ---------------------------------------------------------------------------
// The call halfway through a big race in Road to F1 (lib/roadToF1.js). Every
// story is our own. {rival} is the rival of the career, {mate} the teammate.
//
// `when`: what has to be true (wet, f1, rival = close to you on the track).
// An option: `pace` for the rest of the race, `risk` of not finishing, `trust`
// with the team, and for a gamble `odds`, with `lose` when it goes wrong.
// ---------------------------------------------------------------------------
export const CALLS = [
  { id: "safety", title: "Safety car", text: "Somebody has parked it in the wall, and the field bunches up behind the safety car. The pit lane is open.",
    options: [
      { label: "Box for fresh tyres", odds: 0.55, pace: 3.5, lose: -3, text: "Fresh tyres, a short train of cars, and you went through them.", bad: "You came out in traffic and stayed there." },
      { label: "Stay out and keep the place", note: "Old tyres, but clear air.", pace: 0, text: "You kept the place at the restart and managed the rest." },
      { label: "Jump them at the restart", note: "Quick, and it can go wrong.", pace: 1.8, risk: 2.2, text: "You were gone before they had their foot down." },
    ] },
  { id: "drops", when: { wet: false }, title: "Drops on the visor", text: "It starts to rain in the last sector, and only there. Nobody has stopped yet.",
    options: [
      { label: "First in for rain tyres", odds: 0.45, pace: 5, lose: -4, text: "One lap later it poured, and you were the only one ready.", bad: "The cloud moved on. You had the wrong tyres on a dry track." },
      { label: "Wait for the others", note: "Do what everybody does.", pace: 0, text: "You waited, they waited, and it stopped again." },
    ] },
  { id: "heat", title: "Too hot", text: "The engine temperature is climbing. Your engineer sounds very calm, which is never a good sign.",
    options: [
      { label: "Lift and cool it down", note: "Slower, but it will last.", pace: -1.2, risk: 0.2, text: "You lifted before every corner and brought it to the flag." },
      { label: "Keep pushing", note: "It may not last.", pace: 1, risk: 3, text: "The engine held. The engineers aged ten years." },
    ] },
  { id: "duel", when: { rival: true }, title: "{rival} again", text: "{rival} is right there, wheel to wheel with you, as so often. There is room for one and a half cars.",
    options: [
      { label: "Send it down the inside", odds: 0.55, pace: 3, lose: -2, risk: 1.8, text: "Late on the brakes, clean, and past {rival}.", bad: "You ran wide, and {rival} said thank you." },
      { label: "Make them wait", note: "Sit there and look after the tyres.", pace: 0.4, text: "You sat in the mirrors until the tyres decided it." },
    ] },
  { id: "drying", when: { wet: true }, title: "A dry line", text: "There is a dry line now, as wide as a towel. Everywhere else it is still wet.",
    options: [
      { label: "Slicks, now", odds: 0.5, pace: 5, lose: -4, risk: 1.4, text: "Two careful laps, and then three seconds a lap quicker than anybody.", bad: "One lap too early. You saw a lot of grass." },
      { label: "Stay on the rain tyres", note: "They are nearly gone, but you know them.", pace: 0, text: "You looked for puddles to cool the tyres and got home." },
    ] },
  { id: "orders", when: { f1: true }, title: "Faster than you", text: "The radio: {mate} is on fresher tyres behind you. The team would like you to think about it.",
    options: [
      { label: "Let {mate} past", note: "The team will not forget it.", pace: -1, trust: 2, text: "You let {mate} go. The team said thank you, twice." },
      { label: "The radio is broken", note: "Nor will they forget this.", pace: 0.8, trust: -1.5, text: "You heard nothing, and {mate} saw a lot of your rear wing." },
    ] },
  { id: "tyres", when: { wet: false }, title: "The tyres are going", text: "The front left is finished. There are too many laps left to ignore it and too few to be happy about a stop.",
    options: [
      { label: "One more stop", note: "Costs time, and then you fly.", pace: 0.4, risk: 0.7, text: "You stopped, came out behind, and caught most of them again." },
      { label: "Take them to the end", odds: 0.5, pace: 2.8, lose: -3.2, text: "You drove the last laps on the canvas, and it was enough.", bad: "They fell apart with five laps to go." },
    ] },
];
