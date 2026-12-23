// ---------------------------------------------------------------------------
// What can happen to a driver in Road to F1 (lib/roadToF1.js) between signing
// and the season. Every story is our own. {mate} is the teammate, {rival} the
// strongest driver of another team, {team} your team. Nobody real does anything
// worse here than race hard.
//
// An option has `then` (what comes of it) or, when it is a gamble, `odds` with
// `then` for when it works and `else` for when it does not. The numbers:
//   ovr   for good          form, car, risk   this season only
//   fame  0 to 100          trust   what the team thinks when contracts are due
// `in`: the series it happens in; `if`: what else has to be true.
// ---------------------------------------------------------------------------
const JUNIOR = ["f4", "f3", "f2"];
const F1 = ["f1"];
const t = (text, fx = {}) => ({ text, ...fx });

export const EVENTS = [
  // --- on the way up
  { id: "school", in: ["kart", "f4"], title: "Exams or engines", text: "Your final exams are on the same weekend as the biggest test of the winter. Your parents say it is up to you, in the tone that means it is not.",
    options: [
      { label: "Go testing", then: t("Three hundred laps. You learn more about braking than about maths.", { ovr: 1, trust: 1 }) },
      { label: "Sit the exams", then: t("You pass. The head stays clear all summer.", { form: 1, risk: -0.2 }) },
    ] },
  { id: "van", in: ["kart", "f4"], title: "The van breaks down", text: "Four in the morning, a motorway in the rain, and the van with your kit is dead. The race starts in nine hours.",
    options: [
      { label: "Hitch a ride with a rival team", odds: 0.65, then: t("You arrive grinning, borrow a spanner and make friends for life.", { fame: 2, form: 1 }), else: t("You arrive, your helmet does not. The first round is a write-off.", { form: -1 }) },
      { label: "Wait for the tow truck", then: t("You miss practice and sleep properly for once.", { risk: -0.1 }) },
    ] },
  { id: "sponsor", in: JUNIOR, title: "Money with a catch", text: "A company that makes energy gum wants to pay for your whole season. In return you film adverts on the days between the races.",
    options: [
      { label: "Take the deal", then: t("Your face is on every petrol station. The simulator gathers dust.", { fame: 6, car: 1.5, ovr: -0.7 }) },
      { label: "Turn it down", then: t("The budget stays tight, but every free day goes into driving.", { ovr: 0.8, car: -0.5 }) },
    ] },
  { id: "simnight", in: JUNIOR, title: "The league on Friday nights", text: "Friends ask you to join their online racing league. Fridays, 7 pm, full grid, no mercy.",
    options: [
      { label: "Join every week", odds: 0.7, then: t("Wheel to wheel for two hours a week. You come out sharper in traffic.", { form: 2, fame: 1 }), else: t("Great fun, very late nights. Your trainer is not amused.", { form: -0.7, fame: 1 }) },
      { label: "Stay with the training plan", then: t("Early nights, dull and useful.", { ovr: 0.4 }) },
    ] },
  { id: "academy", in: ["f3", "f2"], title: "An academy calls", text: "A Formula 1 team offers you a place in its junior programme. They would also decide where you race, what you say and what you eat.",
    options: [
      { label: "Sign", then: t("Overalls with a big name on them, and doors that open by themselves.", { fame: 7, trust: 1, form: -0.5 }) },
      { label: "Stay independent", then: t("Your own way, your own mistakes. People respect it.", { ovr: 0.8 }) },
    ] },
  { id: "matecrash", in: JUNIOR, title: "Two cars, one corner", text: "You and {mate} arrive at the same corner on the first lap. Neither of you lifts. The team boss wants to see you both.",
    options: [
      { label: "Take the blame", then: t("It goes quiet in the room. The boss nods. That counted for something.", { trust: 2, fame: -1 }) },
      { label: "Show the onboard video", odds: 0.5, then: t("Frame by frame, you were ahead. {mate} buys the coffee.", { trust: 1, form: 1 }), else: t("Frame by frame, you were not.", { trust: -2 }) },
    ] },
  { id: "engineer", in: JUNIOR, title: "The old engineer", text: "A retired race engineer has watched you all year. He offers to teach you, if you do exactly as he says for one season.",
    options: [
      { label: "Do as he says", then: t("He makes you drive in the wrong gear for a month. Then it clicks.", { ovr: 1.4, form: -1.5 }) },
      { label: "Thank him kindly", then: t("You keep your rhythm and send him a postcard.", { form: 0.7 }) },
    ] },
  { id: "freetest", in: ["f2"], title: "Friday practice", text: "A Formula 1 team has an hour of practice to give away. It clashes with your own preparation for the title fight.",
    options: [
      { label: "Take the hour", odds: 0.6, then: t("Clean laps, useful notes, and a photo your mother frames.", { fame: 8, ovr: 0.6 }), else: t("You find the wall in turn four. It is on every front page.", { fame: -3, form: -1 }) },
      { label: "Stay focused", then: t("Nobody claps, but your set-up is perfect.", { form: 1.3 }) },
    ] },
  { id: "wetgamble", in: JUNIOR, title: "Dark clouds", text: "Last round, dark clouds, dry track. Your engineer asks for a decision now.",
    options: [
      { label: "Wet set-up", odds: 0.45, then: t("Two laps in, it pours. You drive a different race from everybody else.", { form: 2.5, fame: 3 }), else: t("Not one drop. You are a chicane for forty minutes.", { form: -1.5 }) },
      { label: "Dry set-up", then: t("The sensible choice, and a sensible result.", { form: 0.3 }) },
    ] },
  // --- Formula 1
  { id: "teamorder", in: F1, title: "Let your teammate through", text: "The radio crackles: {mate} is faster on fresh tyres, please do not hold up your teammate. You do not feel slow.",
    options: [
      { label: "Move over", then: t("You lift off on the straight. The pit wall will remember it.", { trust: 2.5, fame: -1 }) },
      { label: "Pretend the radio is broken", odds: 0.5, then: t("You hold on to the flag. The fans love it, and the team cannot argue with the points.", { fame: 6, form: 1 }), else: t("You both lose a place to {rival}. The debrief is short and loud.", { trust: -3, fame: 1 }) },
    ] },
  { id: "raindance", in: F1, title: "Slicks in the drizzle", text: "It starts to spit with ten laps left. Everybody dives into the pits. You are on dry tyres and the car still talks to you.",
    options: [
      { label: "Stay out", odds: 0.42, then: t("Ten laps on tiptoes. They show it in every season review for years.", { fame: 9, form: 1.5 }), else: t("Lap eight, gravel, silence.", { fame: 1, form: -1, risk: 0.2 }) },
      { label: "Pit with the rest", then: t("Clean stop, solid points.", { form: 0.5, trust: 0.5 }) },
    ] },
  { id: "development", in: F1, title: "Where the money goes", text: "{team} can afford one big update. The engineers are split and look at you.",
    options: [
      { label: "More downforce", then: t("The car is a dream in the corners and a brick on the straights. Net gain.", { car: 1.5 }) },
      { label: "The wild idea", odds: 0.45, then: t("Nobody understands why it works. It works.", { car: 4, fame: 2 }), else: t("Nobody understands why it does not work.", { car: -2.5 }) },
      { label: "Save it for next year", then: t("A lean season, and a boss who likes how you think.", { car: -1, trust: 2 }) },
    ] },
  { id: "documentary", in: F1, title: "Cameras everywhere", text: "A film crew wants to follow you for a whole season. Every breakfast, every debrief, every bad mood.",
    options: [
      { label: "Let them in", then: t("The world learns that you talk to your steering wheel. You are a star.", { fame: 10, form: -1 }) },
      { label: "Close the door", then: t("Your garage stays a quiet place.", { form: 1 }) },
    ] },
  { id: "simulator", in: F1, title: "A week in the simulator", text: "The factory asks for seven days in the simulator. Your friends have just booked a week by the sea.",
    options: [
      { label: "Drive the simulator", then: t("Nine hundred virtual laps. The engineers finally believe you about the rear.", { car: 1.2, trust: 1.5 }) },
      { label: "Go to the sea", then: t("You come back rested and with a sunburn in the shape of a helmet strap.", { form: 1.2, trust: -1 }) },
    ] },
  { id: "trainer", in: F1, title: "A new trainer", text: "A trainer promises you will never be tired in the last ten laps again. His methods involve cold lakes.",
    options: [
      { label: "Into the lake", odds: 0.7, then: t("It is awful. It works.", { ovr: 0.9, form: 0.5 }), else: t("You catch a cold that lasts until spring.", { form: -1.5 }) },
      { label: "Keep your routine", then: t("Same gym, same playlist, same you.", { form: 0.3 }) },
    ] },
  { id: "duel", in: F1, title: "A duel with {rival}", text: "Three races in a row you and {rival} end up side by side. Now there is one gap left, on the outside, at 300.",
    options: [
      { label: "Go for it", odds: 0.5, then: t("Around the outside. {rival} shakes your hand afterwards and means it.", { fame: 8, form: 1.5 }), else: t("Wheels touch. Both cars park next to each other in the run-off.", { form: -1, risk: 0.15 }) },
      { label: "Wait for a better moment", then: t("It comes two races later, in the pits.", { form: 0.6 }) },
    ] },
  { id: "matespeed", in: F1, title: "Your teammate is quicker", text: "{mate} finds two tenths in the fast corners. The data is there for you to read, and it hurts.",
    options: [
      { label: "Copy the lines", then: t("You swallow your pride and gain a tenth and a half.", { ovr: 0.8, fame: -1 }) },
      { label: "Find your own way", odds: 0.45, then: t("You find three tenths where nobody looked.", { ovr: 1.4, fame: 2 }), else: t("You find the barrier where everybody had looked.", { form: -1.2 }) },
    ] },
  { id: "strategist", in: F1, title: "One stop or two", text: "The strategist wants two stops. You feel the tyres could go to the end.",
    options: [
      { label: "Trust the strategist", odds: 0.65, then: t("Fresh tyres, twelve overtakes, a happy strategist.", { form: 1.2, trust: 1 }), else: t("You come out behind a train of cars and stay there.", { form: -0.6, trust: 1 }) },
      { label: "Trust your hands", odds: 0.5, then: t("The tyres last to the metre.", { form: 1.8, fame: 3 }), else: t("The tyres last until six laps before the end.", { form: -1.2 }) },
    ] },
  { id: "charity", in: F1, title: "A letter from a fan", text: "A nine-year-old writes that karting is too expensive. She draws you on the podium, slightly taller than you are.",
    options: [
      { label: "Pay for her season", then: t("She wins her first race and sends you the trophy to look after.", { fame: 5, form: 0.5 }) },
      { label: "Send a signed cap", then: t("The cap hangs above her bed.", { fame: 1 }) },
    ] },
  { id: "interview", in: F1, title: "The question", text: "After a bad race somebody asks if the car is good enough for you. The whole team is watching.",
    options: [
      { label: "Say what you think", odds: 0.4, then: t("It was a wake-up call. The factory works through the summer.", { car: 2.5, fame: 4 }), else: t("The factory works through the summer without saying hello.", { trust: -3, fame: 4 }) },
      { label: "Protect the team", then: t("We win and lose together. The mechanics print it on a T-shirt.", { trust: 2 }) },
    ] },
  { id: "power", in: F1, title: "A new engine map", text: "The engine people have found more power. They have also found that it sometimes stops.",
    options: [
      { label: "Run it", then: t("Fast on every straight, and one eye on the temperature.", { car: 2.5, risk: 0.5 }) },
      { label: "Stay safe", then: t("The car always gets home.", { risk: -0.3 }) },
    ] },
  { id: "helmet", in: F1, title: "The lucky helmet", text: "Your lucky helmet no longer meets the rules. The new one is lighter, safer and feels wrong.",
    options: [
      { label: "Get used to it", then: t("After three races you forget about it.", { form: 0.4 }) },
      { label: "Paint it like the old one", odds: 0.75, then: t("From the inside nobody can tell. From the outside neither.", { form: 1, fame: 1 }), else: t("The visor fogs up at the worst time. You blame the paint.", { form: -0.7 }) },
    ] },
  { id: "mentor", in: F1, if: { minAge: 30 }, title: "The kid in the other car", text: "{mate} asks if you could walk the track together. You know things that took you ten years.",
    options: [
      { label: "Share everything", then: t("The team has never worked better, and you have never explained so much.", { car: 1.5, trust: 2.5, form: -0.5 }) },
      { label: "Keep your secrets", then: t("You smile and talk about the weather.", { form: 0.8, trust: -1 }) },
    ] },
  { id: "body", in: F1, if: { minAge: 34 }, title: "The neck", text: "The body takes longer now. The doctor suggests skipping the winter tests.",
    options: [
      { label: "Rest", then: t("You arrive at the first race fresh and slightly out of practice.", { ovr: 0.8, form: -0.8 }) },
      { label: "Test anyway", odds: 0.5, then: t("It hurts, and you are quick.", { form: 1.8 }), else: t("It hurts, and it goes on hurting.", { ovr: -1, form: -1 }) },
    ] },
  { id: "restyle", in: F1, if: { minAge: 27 }, title: "Learn to drive again", text: "The new tyres punish the way you drive. You could change everything about it, in the middle of a career.",
    options: [
      { label: "Start from scratch", odds: 0.55, then: t("Half a year of ugly laps, and then you are better than before.", { ovr: 2, form: -1 }), else: t("Too many habits for one winter.", { ovr: -0.8, form: -0.8 }) },
      { label: "Make the car come to you", then: t("The engineers bend the car around you. It mostly holds.", { car: 0.6 }) },
    ] },
  { id: "titlefight", in: F1, if: { minCar: 88 }, title: "All or nothing", text: "The car can win the title. The question is how you want to win it.",
    options: [
      { label: "Attack every weekend", then: t("Every Saturday is a final. The mechanics order more front wings.", { form: 2.2, risk: 0.45, fame: 3 }) },
      { label: "Collect points", then: t("Second place is a good day. You keep telling yourself that.", { form: 0.3, risk: -0.4 }) },
    ] },
  { id: "backmarker", in: F1, if: { maxCar: 75 }, title: "The back of the grid", text: "The car is slow and everybody knows it. A journalist asks why you still get up in the morning.",
    options: [
      { label: "Because one point is a win", odds: 0.6, then: t("In the chaos of a wet Sunday you bring home points. The garage sings.", { fame: 5, trust: 2 }), else: t("The chaos of a wet Sunday happens to you instead.", { trust: 1 }) },
      { label: "Because the others are watching", then: t("Every overtake is a letter of application.", { fame: 4, form: 0.8, trust: -1 }) },
    ] },
  { id: "homerace", in: F1, title: "Your home race", text: "They have painted your name on a grandstand. Everybody you went to school with wants a ticket.",
    options: [
      { label: "Take your time for everyone", then: t("Four hundred photos. You sleep three hours and smile all weekend.", { fame: 6, form: -0.6 }) },
      { label: "Hide in the motorhome", then: t("You miss the party and hit every apex.", { form: 1, fame: -1 }) },
    ] },
];
