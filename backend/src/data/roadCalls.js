// ---------------------------------------------------------------------------
// The call halfway through a big race in Road to F1 (lib/roadToF1.js). Every
// story is our own. {rival} is the rival of the career, {mate} the teammate.
//
// `when`: what has to be true, all of it (situationOf in lib/roadToF1.js):
//   wet, f1, kart, last (the last race of the season)
//   rival (close to you on the track), front (in the first three), back (12th or worse)
//   street, hot, fast (what kind of circuit it is, see TRACKS)
// `skill`: what the driver needs for it (lib/roadSkills.js); without one it is the
// same for everybody.
// An option: `pace` for the rest of the race, `risk` of not finishing, `trust`
// with the team, `duel` what the 3D race shows of it: ["past", who] for going past
// somebody ("rival", "mate" or "ahead", the car in front), "cover" for keeping
// them behind. And for a gamble `odds`, with `lose` when it goes wrong.
// ---------------------------------------------------------------------------
export const TRACKS = {
  street: ["Monaco", "Jeddah", "Baku", "Singapore", "LasVegas", "Madrid"],
  hot: ["Bahrain", "Miami", "Hungaroring", "Singapore", "Losail"],
  fast: ["Monza", "Spa", "Jeddah", "Baku", "LasVegas", "Silverstone"],
};

export const CALLS = [
  { id: "safety", skill: "tyres", title: "Safety car", text: "Somebody has parked it in the wall, and the field bunches up behind the safety car. The pit lane is open.",
    options: [
      { label: "Box for fresh tyres", odds: 0.55, pace: 3.5, lose: -3, text: "Fresh tyres, a short train of cars, and you went through them.", bad: "You came out in traffic and stayed there." },
      { label: "Stay out and keep the place", note: "Old tyres, but clear air.", pace: 0, text: "You kept the place at the restart and managed the rest." },
      { label: "Jump them at the restart", note: "Quick, and it can go wrong.", pace: 1.8, risk: 2.2, text: "You were gone before they had their foot down." },
    ] },
  { id: "drops", skill: "wet", when: { wet: false }, title: "Drops on the visor", text: "It starts to rain in the last sector, and only there. Nobody has stopped yet.",
    options: [
      { label: "First in for rain tyres", odds: 0.45, pace: 5, lose: -4, text: "One lap later it poured, and you were the only one ready.", bad: "The cloud moved on. You had the wrong tyres on a dry track." },
      { label: "Wait for the others", note: "Do what everybody does.", pace: 0, text: "You waited, they waited, and it stopped again." },
    ] },
  { id: "heat", skill: "tyres", title: "Too hot", text: "The engine temperature is climbing. Your engineer sounds very calm, which is never a good sign.",
    options: [
      { label: "Lift and cool it down", note: "Slower, but it will last.", pace: -1.2, risk: 0.2, text: "You lifted before every corner and brought it to the flag." },
      { label: "Keep pushing", note: "It may not last.", pace: 1, risk: 3, text: "The engine held. The engineers aged ten years." },
    ] },
  { id: "duel", skill: "duels", when: { rival: true }, title: "{rival} again", text: "{rival} is right there, wheel to wheel with you, as so often. There is room for one and a half cars.",
    options: [
      { label: "Send it down the inside", duel: ["past", "rival"], odds: 0.55, pace: 3, lose: -2, risk: 1.8, text: "Late on the brakes, clean, and past {rival}.", bad: "You ran wide, and {rival} said thank you." },
      { label: "Make them wait", note: "Sit there and look after the tyres.", pace: 0.4, text: "You sat in the mirrors until the tyres decided it." },
    ] },
  { id: "drying", skill: "wet", when: { wet: true }, title: "A dry line", text: "There is a dry line now, as wide as a towel. Everywhere else it is still wet.",
    options: [
      { label: "Slicks, now", odds: 0.5, pace: 5, lose: -4, risk: 1.4, text: "Two careful laps, and then three seconds a lap quicker than anybody.", bad: "One lap too early. You saw a lot of grass." },
      { label: "Stay on the rain tyres", note: "They are nearly gone, but you know them.", pace: 0, text: "You looked for puddles to cool the tyres and got home." },
    ] },
  { id: "orders", when: { f1: true }, title: "Faster than you", text: "The radio: {mate} is on fresher tyres behind you. The team would like you to think about it.",
    options: [
      { label: "Let {mate} past", note: "The team will not forget it.", pace: -1, trust: 2, text: "You let {mate} go. The team said thank you, twice." },
      { label: "The radio is broken", note: "Nor will they forget this.", pace: 0.8, trust: -1.5, text: "You heard nothing, and {mate} saw a lot of your rear wing." },
    ] },
  { id: "tyres", skill: "tyres", when: { wet: false }, title: "The tyres are going", text: "The front left is finished. There are too many laps left to ignore it and too few to be happy about a stop.",
    options: [
      { label: "One more stop", note: "Costs time, and then you fly.", pace: 0.4, risk: 0.7, text: "You stopped, came out behind, and caught most of them again." },
      { label: "Take them to the end", odds: 0.5, pace: 2.8, lose: -3.2, text: "You drove the last laps on the canvas, and it was enough.", bad: "They fell apart with five laps to go." },
    ] },

  // --- where you are on the road
  { id: "leading", skill: "tyres", when: { front: true }, title: "Clean air", text: "There is almost nobody in front of you. The radio asks how the tyres are, and they want an honest answer.",
    options: [
      { label: "Push and build a gap", note: "Quick, and hard on everything.", pace: 1.4, risk: 1.8, text: "You put two seconds between you and the rest and kept them there." },
      { label: "Only as fast as you have to", note: "Save the car for the end.", pace: 0.2, risk: 0.5, text: "You drove to a number on the dashboard and had tyres left at the end." },
    ] },
  { id: "hunted", skill: "tyres", when: { front: true, kart: false }, title: "They stop, do you?", text: "The car behind you dives into the pits. If you stay out, they get a free lap on new tyres.",
    options: [
      { label: "Cover them, box now", note: "Safe, but earlier than planned.", pace: 0.2, text: "You came out half a car length ahead, and that was the race." },
      { label: "Stay out longer", odds: 0.5, pace: 3, lose: -2.6, text: "Your tyres were fresher at the end, and it showed.", bad: "They found more time on that lap than anybody had planned for." },
    ] },
  { id: "traffic", skill: "duels", when: { back: true }, title: "Stuck in the train", text: "Eight cars, nose to tail, and you are the last carriage. Nobody gets past anybody.",
    options: [
      { label: "Drop back and cool the tyres", note: "Patience now, one attack later.", pace: 0.5, risk: 0.7, text: "You waited, and when their tyres went off you took three of them." },
      { label: "Dive in wherever there is a gap", note: "There is not much room.", pace: 1.8, risk: 2.6, text: "Elbows out, one after the other. It was not pretty, but it worked." },
    ] },
  { id: "nothing", skill: "tyres", when: { back: true, kart: false }, title: "Nothing to lose", text: "You are a long way back. The team has a strange strategy on the last page of the folder and asks if you want to try it.",
    options: [
      { label: "Try the strange one", odds: 0.4, pace: 5, lose: -2.5, text: "It should not have worked. Everybody in the garage pretends it was the plan.", bad: "There was a reason it was on the last page." },
      { label: "Stick to the plan", note: "Take what comes.", pace: 0, text: "You drove the plan and picked up what others dropped." },
    ] },

  // --- the rival
  { id: "undercut", skill: "tyres", when: { rival: true, kart: false }, title: "{rival} heads for the pits", text: "{rival} is right by you and peels off into the pit lane. Your crew is standing ready.",
    options: [
      { label: "Follow them in", note: "Same tyres, same fight.", pace: 0.3, text: "You both came out together, and the fight went on where it had stopped." },
      { label: "Two fast laps first", odds: 0.55, pace: 2.6, lose: -2.4, text: "Two perfect laps, and you came out ahead of {rival}.", bad: "The second lap was one too many. {rival} was long gone." },
    ] },
  { id: "mirror", skill: "duels", when: { rival: true }, title: "In the mirrors", text: "{rival} has been showing you the nose in every braking zone for five laps. It is getting on your nerves, which is the idea.",
    options: [
      { label: "Close the door", duel: ["cover", "rival"], note: "Legal, just about.", pace: 1.1, risk: 2, text: "You covered the inside every single time, and {rival} ran out of ideas." },
      { label: "Let them by and follow", odds: 0.5, pace: 2.4, lose: -1.8, text: "You sat behind {rival}, saved your tyres and took the place back at the end.", bad: "You let {rival} by, and that was the last you saw of them." },
    ] },
  { id: "together", skill: "duels", when: { rival: true, front: false }, title: "A truce", text: "You and {rival} are holding each other up, and the cars in front are getting away. If you stopped fighting, you would both be quicker.",
    options: [
      { label: "Work together for now", note: "Settle it later.", pace: 1, risk: 0.8, text: "Ten laps without a fight. You caught the group in front, and then it was on again." },
      { label: "No presents", duel: ["past", "rival"], odds: 0.5, pace: 2.2, lose: -1.8, risk: 1.5, text: "One hard move, and {rival} was behind you for good.", bad: "You fought each other, and two others said thank you." },
    ] },

  // --- the circuit
  { id: "walls", skill: "fitness", when: { street: true }, title: "Close to the walls", text: "There are walls on both sides and no room for mistakes. Every centimetre you leave costs time.",
    options: [
      { label: "Brush the walls", note: "Fast, until you hit one.", pace: 1.8, risk: 2.6, text: "There was paint on all four tyres at the end, and not a scratch on the car." },
      { label: "Leave a little room", note: "You cannot win it against a wall.", pace: -0.3, risk: 0.4, text: "You left a hand's width everywhere and saw others who had not." },
    ] },
  { id: "manhole", skill: "tyres", when: { street: true, kart: false }, title: "Something on the road", text: "Yellow flags. There are bits of a front wing in the braking zone, and race control cannot decide what to do about it.",
    options: [
      { label: "Pit now, they will stop it", odds: 0.5, pace: 3.6, lose: -3, text: "The safety car came out as you left the pits. Perfect.", bad: "A marshal ran out, picked it up and ran back. No safety car." },
      { label: "Slow down and wait", note: "First see what happens.", pace: 0, risk: 0.8, text: "You picked your way around it and carried on." },
    ] },
  { id: "sweat", skill: "fitness", when: { hot: true, wet: false }, title: "The drink does not work", text: "It is fifty degrees in the cockpit and nothing comes out of the drinks tube. There is still half a race to go.",
    options: [
      { label: "Grit your teeth", note: "Mistakes come when you are tired.", pace: 0.9, risk: 2, text: "You could hardly climb out of the car, but you did not lose a tenth." },
      { label: "Find a rhythm you can hold", note: "Give up a little every lap.", pace: -0.5, risk: 0.6, text: "You counted your breaths on the straights and brought it home." },
    ] },
  { id: "brakes", skill: "duels", when: { hot: true }, title: "Hot brakes", text: "The brake pedal is getting longer, lap by lap. Your engineer would like you to stay out of the air of the car in front.",
    options: [
      { label: "Pull out and cool them", note: "Costs a place or so, not the race.", pace: -0.6, risk: 0.4, text: "Two laps in clean air, and the pedal was back." },
      { label: "Attack before they are gone", odds: 0.5, pace: 2.6, lose: -2, risk: 1.8, text: "You got past in time and had the air to yourself.", bad: "You ran out of brakes before you ran out of straight." },
    ] },
  { id: "tow", skill: "duels", when: { fast: true, wet: false }, title: "A tow", text: "The straight is long and the car in front punches a hole in the air. You could get a run on them, but so could the one behind you.",
    options: [
      { label: "Pull out early", duel: ["past", "ahead"], note: "The usual way.", pace: 0.5, text: "You were alongside before the braking zone. Done." },
      { label: "Wait until the very last moment", duel: ["past", "ahead"], odds: 0.55, pace: 2.6, lose: -2.2, risk: 1.6, text: "Out of the slipstream, down the inside, and two of them at once.", bad: "You braked for the corner and ended up in the escape road." },
    ] },
  { id: "wing", skill: "speed", when: { fast: true, kart: false }, title: "Less wing", text: "They could take some front wing out at the stop. You would fly on the straights and slide everywhere else.",
    options: [
      { label: "Take it out", odds: 0.5, pace: 3, lose: -2.6, text: "Nobody could stay with you on the straights.", bad: "Fast in a straight line, and a passenger in the corners." },
      { label: "Leave it alone", note: "You know what you have.", pace: 0, text: "The car stayed as it was, and you knew every slide by name." },
    ] },

  // --- the weather
  { id: "spray", skill: "wet", when: { wet: true }, title: "No view", text: "You can see the red light of the car in front, and sometimes not even that.",
    options: [
      { label: "Stay close and trust the light", note: "If they go off, so do you.", pace: 1.6, risk: 2.3, text: "You followed a red dot for ten laps and came out in front of it." },
      { label: "Drop back until you can see", note: "Slower, and a lot calmer.", pace: -0.6, risk: 0.5, text: "You left a gap, and others found out what was in the spray." },
    ] },
  { id: "river", skill: "wet", when: { wet: true }, title: "A river on the track", text: "The rain is getting heavier, and there is a stream across the fastest corner. There is talk of stopping the race.",
    options: [
      { label: "Stay out, they will stop it", odds: 0.5, pace: 3.8, lose: -3.2, risk: 1.5, text: "Red flag, one lap later. You kept the place you had won and got new tyres for free.", bad: "They did not stop it. Your tyres were finished, and everybody could see it." },
      { label: "Full rain tyres now", note: "It costs a stop, but you stay on the road.", pace: 0.3, risk: 0.6, text: "You were not the quickest, but you were on the track." },
    ] },
  { id: "puddles", skill: "wet", when: { wet: true }, title: "Another line", text: "The rubber on the normal line is as slippery as soap. You learned in karts that there is grip on the outside.",
    options: [
      { label: "Try the outside", odds: 0.6, pace: 2.4, lose: -2.2, risk: 1.4, text: "Grip where nobody else was looking. You drove around the outside of three cars.", bad: "There was no grip on the outside either." },
      { label: "Follow the others", note: "They cannot all be wrong.", pace: 0, text: "You stayed in line and out of trouble." },
    ] },
  { id: "wind", skill: "fitness", when: { wet: false }, title: "The wind has turned", text: "The wind has turned round. The corner that was flat out this morning is not flat out any more, or maybe it is.",
    options: [
      { label: "Keep it flat", note: "One way to find out.", pace: 1.5, risk: 2.4, text: "It was flat. Just." },
      { label: "Lift a little", note: "The wall is still where it was.", pace: -0.1, risk: 0.6, text: "A small lift, every lap, and no surprises." },
    ] },

  // --- the car and the team
  { id: "slowstop", skill: "speed", when: { kart: false }, title: "A wheel sticks", text: "The stop takes six seconds instead of two and a half. The mechanic at the rear left does not dare to look up.",
    options: [
      { label: "Take it out on the tyres", note: "Get it all back, now.", pace: 1.6, risk: 1.9, text: "The angriest five laps of your life, and most of the time was back." },
      { label: "Tell them it is fine", note: "The team will remember it.", pace: 0, trust: 1, text: "You said \"no problem\" on the radio. The mechanic bought you dinner." },
    ] },
  { id: "damage", skill: "speed", title: "A knock on the wing", text: "You touched somebody, and the front wing is hanging a little. It still works, more or less.",
    options: [
      { label: "Drive on with it", odds: 0.55, pace: 1.6, lose: -2.6, risk: 1.5, text: "It held to the flag with one screw and a lot of hope.", bad: "It got worse every lap, and so did you." },
      { label: "Change how you drive", note: "Slower in, faster out.", pace: -0.2, text: "You found a way round it, and hardly anybody noticed." },
    ] },
  { id: "gear", skill: "fitness", title: "Third gear is gone", text: "You pull the paddle for third and nothing happens. All the others are still there.",
    options: [
      { label: "Skip it and push on", note: "The gearbox will not like it.", pace: 0.8, risk: 2.3, text: "From second to fourth, two hundred times. It lasted." },
      { label: "Be gentle with it", note: "Short shifts, early on the power.", pace: -0.7, risk: 0.5, text: "You treated it like an old car and it took you home." },
    ] },
  { id: "penalty", skill: "speed", when: { kart: false }, title: "Under investigation", text: "The stewards are looking at your start. It could be five seconds, and it could be nothing.",
    options: [
      { label: "Drive as if you had the penalty", note: "You need a gap to the car behind.", pace: 1.3, risk: 1.9, text: "You built the gap. The penalty never came, so you kept it." },
      { label: "Wait what they say", odds: 0.6, pace: 1, lose: -1.8, text: "No further action. You had saved your tyres and used them now.", bad: "Five seconds. They were exactly the ones you were missing." },
    ] },
  { id: "matehelp", skill: "duels", when: { f1: true, front: false }, title: "{mate} is stuck too", text: "{mate} is just in front of you and slower on old tyres. The team says you are free to race, and then: but carefully.",
    options: [
      { label: "Go past, hard but fair", duel: ["past", "mate"], note: "The pit wall holds its breath.", pace: 1.4, risk: 1.7, trust: -0.6, text: "Clean, but close enough that somebody on the pit wall had to sit down." },
      { label: "Ask the team to swap you", note: "Polite, and it takes a while.", pace: 0.4, trust: 0.5, text: "It took four laps and three messages, and then {mate} let you go." },
    ] },
  { id: "split", skill: "tyres", when: { f1: true, wet: false }, title: "Two cars, two strategies", text: "The team wants to put its two cars on different tyres. You may choose first, {mate} gets the other one.",
    options: [
      { label: "The soft ones", odds: 0.5, pace: 2.8, lose: -2.4, text: "They were quick at once and held on for just long enough.", bad: "Quick for six laps, and then you were driving on butter." },
      { label: "The hard ones", note: "Slow to warm up, but they last.", pace: 0.3, risk: 0.8, text: "You were nowhere at first and strong at the end." },
    ] },

  // --- more of what a season brings, five times a year
  { id: "vsc", skill: "tyres", when: { kart: false }, title: "Everybody slows down", text: "Virtual safety car. The whole field crawls, and a stop costs half of what it usually does. It could be over any second.",
    options: [
      { label: "Dive into the pits", odds: 0.55, pace: 2.8, lose: -2.5, text: "In and out while the others were still crawling. A stop at half price.", bad: "It ended just as you stopped, and you paid the full price after all." },
      { label: "Stay on the road", note: "Nothing won, nothing lost.", pace: 0, text: "You kept to the speed on the display and went back to racing." },
    ] },
  { id: "early", skill: "speed", when: { wet: false, kart: false, front: false }, title: "A gap in the traffic", text: "There is a hole in the traffic right where you would come out. It is five laps earlier than planned.",
    options: [
      { label: "Stop now", odds: 0.55, pace: 2.6, lose: -2.3, text: "A clear road and new tyres. Everybody who waited was behind a train.", bad: "The clear road was lovely. The last five laps on those tyres were not." },
      { label: "Stick to the lap you planned", note: "Fresher tyres at the end.", pace: 0.2, text: "You stopped when the folder said so, and the tyres lasted." },
    ] },
  { id: "radio", skill: "tyres", when: { kart: false }, title: "Silence on the radio", text: "The radio is dead. No gaps, no plan, only the engine and you.",
    options: [
      { label: "Make your own strategy", odds: 0.5, pace: 2.7, lose: -2.3, text: "You stopped when it felt right. The strategist asked for your notes afterwards.", bad: "It felt right. It was three laps too late." },
      { label: "Read the pit board", note: "One message a lap, like in the old days.", pace: 0.1, text: "Two numbers and an arrow every lap. It turns out that is enough." },
    ] },
  { id: "limits", skill: "speed", when: { street: false }, title: "Last warning", text: "Three times over the white line. Once more, and it is five seconds.",
    options: [
      { label: "Keep using all of the road", odds: 0.55, pace: 2, lose: -2.3, text: "A finger's width inside the line, every lap to the end.", bad: "It was one centimetre. They measured it." },
      { label: "Stay well inside", note: "Slower out of three corners.", pace: -0.2, risk: 0.7, text: "You left the line alone, and the stewards left you alone." },
    ] },
  { id: "redflag", skill: "tyres", when: { kart: false }, title: "Red flag", text: "The race is stopped and everybody stands in the pit lane. You may change tyres before it goes on.",
    options: [
      { label: "The softest they have", odds: 0.5, pace: 3, lose: -2.5, text: "You were two cars further up before the others had warm tyres.", bad: "Great for four laps. There were more than four laps." },
      { label: "Something that lasts", note: "Slow at the restart, better later.", pace: 0.3, risk: 0.8, text: "You held on at the restart and got stronger with every lap." },
    ] },
  { id: "outside", skill: "duels", when: { front: false, back: false }, title: "Side by side", text: "You have been next to the car in front for three corners. The next one goes the other way, and you are on the outside.",
    options: [
      { label: "Stay on the outside", duel: ["past", "ahead"], odds: 0.5, pace: 2.8, lose: -2, risk: 1.7, text: "Around the outside. They will show that one again.", bad: "You ran out of road before you ran out of courage." },
      { label: "Drop back in behind", note: "There will be another corner.", pace: 0.2, risk: 0.8, text: "You tucked in, waited for a mistake, and got one." },
    ] },
  { id: "fuel", skill: "tyres", when: { kart: false }, title: "Thirsty", text: "You are using more fuel than planned. If you go on like this, you will be walking the last kilometre.",
    options: [
      { label: "Save it from now on", note: "Off the throttle early, everywhere.", pace: -0.5, risk: 0.5, text: "You rolled into every corner and had a cupful left at the flag." },
      { label: "Race now, save later", odds: 0.5, pace: 2.3, lose: -2.4, text: "You made your places first and had enough air behind you to save.", bad: "Later came sooner than you thought." },
    ] },
  { id: "cramp", skill: "fitness", title: "Cramp", text: "Your left leg has cramped up. It is the one you brake with.",
    options: [
      { label: "Brake through it", note: "It hurts, and it is not very precise.", pace: 0.9, risk: 2, text: "You shouted into your helmet at every corner. Nobody heard, and you lost nothing." },
      { label: "Brake early for a few laps", note: "Until it goes away.", pace: -0.4, risk: 0.6, text: "Five gentle laps, and the leg belonged to you again." },
    ] },
  { id: "lowsun", skill: "fitness", when: { wet: false }, title: "Straight into the sun", text: "The sun is low, right at the end of the straight. The board that tells you where to brake is somewhere in there.",
    options: [
      { label: "Brake from memory", note: "You have done it all weekend.", pace: 1.2, risk: 2, text: "You counted to three and braked. It was right every time." },
      { label: "Brake a little early", note: "Once a lap, to be on the safe side.", pace: -0.2, risk: 0.5, text: "You gave away a metre a lap and always found the corner." },
    ] },
  { id: "faster", skill: "duels", when: { front: true, kart: false }, title: "Quicker, and right behind you", text: "The car in your mirrors has newer tyres and is a second a lap quicker. It will be here in two laps.",
    options: [
      { label: "Defend every corner", note: "Hard work, for as long as it lasts.", pace: 1.1, risk: 2, text: "You put the car exactly where they wanted to go, lap after lap." },
      { label: "Save the tyres, hit back later", odds: 0.5, pace: 2.4, lose: -2, text: "Their tyres went off before yours did, and you were still there.", bad: "They were gone, and there was no later." },
    ] },
  { id: "allstop", skill: "tyres", when: { back: true, kart: false }, title: "They all stop at once", text: "Half of the field turns into the pits together. If you stay out, you are suddenly a long way up.",
    options: [
      { label: "Stay out and hope", odds: 0.45, pace: 3.8, lose: -2.5, text: "A safety car, ten laps later. You got your stop almost for free.", bad: "Nothing happened. They all came by again, one at a time." },
      { label: "Go in with them", note: "Watch your elbows in the pit lane.", pace: 0.2, text: "You came out in the middle of the pack, on new tyres." },
    ] },
  { id: "electrics", skill: "wet", when: { wet: true }, title: "Water in the electrics", text: "The display goes dark, comes back, and shows you a language you do not speak.",
    options: [
      { label: "Switch it off and on again", odds: 0.6, pace: 1.6, lose: -2.6, text: "It came back before the next corner, better than before.", bad: "It took its time coming back. Several cars went by to look." },
      { label: "Drive without it", note: "Shift by ear.", pace: 0, risk: 1.2, text: "You shifted by the sound of the engine, like your grandfather would have." },
    ] },
  { id: "doublestop", when: { f1: true }, title: "One pit crew, two cars", text: "The team has to stop both cars on the same lap. One of you will have to wait behind the other.",
    options: [
      { label: "Say that you go first", note: "The whole garage will hear it.", pace: 1.1, trust: -1, text: "You were in and out. {mate} stood behind you and counted." },
      { label: "Let {mate} go first", note: "The crew will not forget it.", pace: -0.8, trust: 1.6, text: "Four long seconds behind {mate}. The crew thanked you one by one." },
    ] },
  { id: "backup", skill: "duels", when: { street: true, front: false }, title: "Nobody can pass here", text: "The road is so narrow that you could drive at walking pace and still keep your place. That gives your strategist an idea.",
    options: [
      { label: "Hold them all up", odds: 0.55, pace: 2.4, lose: -1.8, text: "You drove slowly on purpose, made a gap, and stopped into it.", bad: "Somebody found a way past after all. It was not even close." },
      { label: "Just drive", note: "No tricks.", pace: 0.2, text: "You drove your laps and let the walls do the defending." },
    ] },
  { id: "smoke", skill: "duels", when: { rival: true, kart: false }, title: "Smoke from {rival}", text: "There is a thin blue line of smoke behind {rival}. It could be oil, and it could be the end of that engine.",
    options: [
      { label: "Get past before it blows", duel: ["past", "rival"], note: "Close to a car that may stop any second.", pace: 1.5, risk: 1.9, text: "Out of the smoke, down the inside, and gone." },
      { label: "Keep your distance", note: "Oil on the visor helps nobody.", pace: 0, risk: 0.6, text: "You stayed out of the smoke and drove your own race." },
    ] },
  { id: "bag", skill: "speed", when: { kart: false }, title: "A plastic bag", text: "There is a shopping bag stuck to your front wing. It is costing you downforce, and it is on television.",
    options: [
      { label: "Shake it off over the kerbs", note: "Hard on the car.", pace: 1.2, risk: 1.9, text: "Third kerb, and off it flew. The crowd cheered for the bag." },
      { label: "Leave it for the pit crew", note: "They will take it off at the stop.", pace: -0.3, risk: 0.7, text: "The mechanic pulled it off, folded it and put it in his pocket." },
    ] },
  { id: "pressure", skill: "tyres", when: { wet: false }, title: "A slow puncture", text: "The rear left is losing a little air. Not much. The team can see it, and so can you, in every right-hander.",
    options: [
      { label: "Drive on and watch it", odds: 0.5, pace: 2.6, lose: -2.6, risk: 1.4, text: "It lost air so slowly that it reached the flag before the rim did.", bad: "Then it lost all of it at once, at the far end of the lap." },
      { label: "Change it now", note: "Better now than on three wheels.", pace: 0, risk: 0.6, text: "New tyre, clear head, and off you went after them." },
    ] },
  { id: "lapped", skill: "duels", when: { front: true }, title: "Blue flags", text: "Four slow cars in front of you, about to be lapped and busy with each other. None of them is looking in the mirrors.",
    options: [
      { label: "Straight through the middle", note: "Quick, if they all stay where they are.", pace: 1.4, risk: 2, text: "Four cars in two corners. One of them waved." },
      { label: "Wait for the straight", note: "Costs a second or two.", pace: 0, risk: 0.7, text: "You let them see you first and went by without a scratch." },
    ] },
  { id: "lastbig", skill: "fitness", when: { last: true, kart: false }, title: "They want to tell you the points", text: "The engineer has the championship table in front of him and asks if you want to know how it stands.",
    options: [
      { label: "Tell me everything", odds: 0.55, pace: 2.6, lose: -2, text: "You did the sums on the straight and drove like it.", bad: "You did the sums on the straight and missed the corner after it." },
      { label: "Tell me after the flag", note: "One lap at a time.", pace: 0.4, risk: 0.8, text: "You asked for silence and drove to the flag." },
    ] },

  // --- the last race, and karts
  { id: "finale", skill: "fitness", when: { last: true, kart: false }, title: "The last laps of the year", text: "The season is nearly over. Whatever you save now, you will never need again.",
    options: [
      { label: "Everything the car has", note: "Engine, tyres, brakes. All of it.", pace: 2, risk: 2.8, text: "You used up everything, and the car stopped on the slowing down lap." },
      { label: "Head down, no mistakes", note: "Points now are worth as much as any.", pace: 0.2, risk: 0.5, text: "No heroics on the last day. You brought it home." },
    ] },
  { id: "bumper", skill: "duels", when: { kart: true }, title: "Bumper to bumper", text: "Six karts in a row, and the first one is slow. Somebody is going to try something in the hairpin.",
    options: [
      { label: "Be that somebody", odds: 0.5, pace: 3, lose: -2.4, risk: 1.6, text: "Up the inside, two of them at once, and gone.", bad: "You went in, and the door was shut." },
      { label: "Wait for the mess", note: "And drive through it.", pace: 0.4, text: "They all went for the same corner. You took the other line." },
    ] },
  { id: "chain", skill: "fitness", when: { kart: true }, title: "A strange noise", text: "Something behind your seat is rattling. It might be the chain, and it might be nothing.",
    options: [
      { label: "Ignore it", note: "What you cannot see, you cannot fix.", pace: 0.9, risk: 2.2, text: "It was the seat. It had been the seat all year." },
      { label: "Take it easy on the kerbs", note: "Give the kart a rest.", pace: -0.5, risk: 0.5, text: "You stayed off the kerbs and the kart stayed in one piece." },
    ] },
];
