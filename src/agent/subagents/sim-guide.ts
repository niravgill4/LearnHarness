/**
 * What an AI model is told about the simulation engine. Kept short on purpose:
 * small models follow two worked examples better than a long reference.
 */
export const SIM_EXAMPLE_MOTION = `sim({
  about: "A ball is thrown. Change the angle and see where it lands.",
  assumptions: "no air resistance, flat ground.",
  view: { x: [0, 45], y: [0, 22], xLabel: "Distance (m)", yLabel: "Height (m)" },
  controls: {
    angle: { label: "Angle", unit: "°", min: 10, max: 80, value: 45, step: 1 },
    speed: { label: "Speed", unit: "m/s", min: 5, max: 20, value: 18 },
  },
  setup(c) {
    const a = c.p.angle * Math.PI / 180;
    return { x: 0, y: 0, vx: c.p.speed * Math.cos(a), vy: c.p.speed * Math.sin(a) };
  },
  rates(c) {
    return { x: c.s.vx, y: c.s.vy, vy: -9.81 };
  },
  until: (c) => c.t > 0 && c.s.y <= 0,
  draw(c) {
    c.trail("path", [c.s.x, c.s.y], { color: "blue" });
    c.arrow([c.s.x, c.s.y], [c.s.x + c.s.vx * 0.3, c.s.y + c.s.vy * 0.3], { color: "orange", label: "velocity" });
    c.dot([c.s.x, c.s.y], { size: 9, color: "blue" });
  },
  readouts: { "Distance (m)": (c) => c.s.x, "Height (m)": (c) => c.s.y },
  graphs: [{ title: "Height over time", yLabel: "m", lines: { Height: (c) => c.s.y } }],
  steps: [
    { say: "Predict where the ball lands, then watch.", set: { angle: 45 } },
    { say: "60° goes higher. Does it also go further?", set: { angle: 60 } },
  ],
  tests: [{ set: { angle: 45, speed: 18 }, after: 5, expect: { Distance: 33 }, within: 0.6 }],
});`;

export const SIM_EXAMPLE_FORMULA = `sim({
  about: "Two waves add up to the thick line.",
  view: { x: [0, 10], y: [-3, 3], equal: false, xLabel: "Position (m)" },
  controls: {
    shift: { label: "Phase shift", unit: "°", min: 0, max: 360, value: 0, step: 5 },
    amp: { label: "Second wave height", min: 0, max: 1.5, value: 1 },
  },
  presets: { "Add up": { shift: 0 }, "Cancel out": { shift: 180, amp: 1 } },
  draw(c) {
    const a = (x) => Math.sin(2 * x - 2 * c.t);
    const b = (x) => c.p.amp * Math.sin(2 * x - 2 * c.t + c.p.shift * Math.PI / 180);
    c.curve(a, { color: "blue", width: 1.5 });
    c.curve(b, { color: "orange", width: 1.5 });
    c.curve((x) => a(x) + b(x), { color: "purple", width: 4, label: "sum" });
    c.note(c.p.shift === 180 ? "Crest meets trough, so they cancel." : "The thick line adds the two thin ones.");
  },
  ask: { question: "Can two waves add up to nothing?", options: ["Yes", "No"], answer: "Yes", say: "When a crest always meets a trough of the same height. Try Cancel out." },
  readouts: { "Combined height": (c) => Math.hypot(1 + c.p.amp * Math.cos(c.p.shift * Math.PI / 180), c.p.amp * Math.sin(c.p.shift * Math.PI / 180)) },
  tests: [{ set: { shift: 180, amp: 1 }, expect: { "Combined height": 0 }, within: 0.01 }],
});`;

export const SIM_EXAMPLE_CROSSING = `// Shared by draw, readouts and tests, so it is above sim().
const units = (c) => c.p.fixed / (c.p.price - 8); // each unit costs 8 to make
sim({
  about: "Where sales cover costs. Change the price and watch the crossing move.",
  view: { x: [0, 220], y: [0, 3000], equal: false, xLabel: "Units sold", yLabel: "Money ($)" },
  controls: {
    price: { label: "Price", unit: "$", min: 12, max: 30, value: 20 },
    fixed: { label: "Fixed cost", unit: "$", min: 100, max: 800, value: 400 },
  },
  draw(c) {
    c.curve((x) => c.p.price * x, { color: "blue", label: "revenue" });
    c.curve((x) => c.p.fixed + 8 * x, { color: "orange", label: "cost" });
    c.dot([units(c), c.p.price * units(c)], { size: 8, color: "ink", label: "break-even" });
  },
  readouts: { "Break-even units": (c) => units(c), "Money at break-even ($)": (c) => c.p.price * units(c) },
  tests: [{ set: { price: 18, fixed: 500 }, expect: { "Break-even units": 500 / (18 - 8) } }],
});`;

export const SIM_GUIDE = `THE SIMULATION ENGINE
You write one JavaScript call, sim({...}). The engine supplies everything else: canvas, play, pause, reset,
speed, a time slider, sliders and buttons for the controls, live values, graphs, dark mode, touch, keyboard
and phone layout. Do not write HTML, CSS, canvas, event or animation-frame code. No imports.

Every function gets one argument, c:
  c.p.name  the current value of a control       c.t   seconds since the start
  c.s       your state, made by setup(c)         c.dt  length of one step in seconds
  c.random()  a random number from 0 to 1

Fields of sim({...}), all optional except draw:
  about        one short sentence for the learner: what this is and what to try
  assumptions  what is simplified
  view         { x: [min, max], y: [min, max], xLabel, yLabel }  The range to show, in real units, not pixels.
               equal: false when x and y have different units. axes: false hides the axes.
               Add z: [min, max] for a 3D scene that the learner can turn; then use [x, y, z] points.
  controls     { name: { label, unit, min, max, value, step } }  a slider
               { name: { label, value: true } }  a switch    { name: { label, options: ["A", "B"] } }  a choice
               { name: { label, press(c) { c.s.x = 0 } } }  a button
               Add when: (c) => c.p.scene === "Straw" to show a control only while it has something to do.
  presets      { "Name": { control: value } }
  setup(c)     returns the starting state. If it reads a control, changing that control restarts the run.
  rates(c)     returns how fast each state value changes per second: the law, not the solution. The engine
               adds it up accurately. Use this for everything that moves over time by a law, and nothing else.
               A value that a formula gives straight from the controls (a price, a crossing point, an image
               distance) does not change with time: compute it in draw and readouts, with no setup, rates or step.
               rates returns the change per second, never the value itself. The laws:
                 falling           { y: c.s.v, v: -g }
                 with air drag     { y: c.s.v, v: -g - (k / m) * c.s.v * Math.abs(c.s.v) }
                 mass on a spring  { x: c.s.v, v: -(k / m) * c.s.x - (b / m) * c.s.v }
                 pendulum          { angle: c.s.w, w: -(g / L) * Math.sin(c.s.angle) }   bob at [L*sin(angle), -L*cos(angle)]
                 orbit             { x: c.s.vx, y: c.s.vy, vx: -GM * c.s.x / r**3, vy: -GM * c.s.y / r**3 }
                 decay, cooling    { n: -k * c.s.n }                growth to a limit  { n: r * c.s.n * (1 - c.s.n / K) }
                 epidemic          { S: -b*S*I, I: b*S*I - k*I, R: k*I }
  step(c)      for events and counting: bounces, collisions, random choices. Changes c.s directly, uses c.dt.
               Leave both out when everything follows from c.t and the controls.
  until(c)     return true to end the run. duration: seconds, does the same.
  draw(c)      draws one frame with the shapes below
  pictures     [{ title, view, draw(c) }]  more pictures, each with its own view. A second way to look at the same
               thing (a bar that splits, a path straightened out, the view from above) is a picture of its own.
               Never squeeze two pictures into one view.
  readouts     { "Label (unit)": (c) => number }  live values, 2 to 5
  graphs       [{ title, yLabel, lines: { "Name": (c) => number } }]  values over time
               [{ title, x: [min, max], xLabel, curves: { "Name": (x, c) => y }, marker: (c) => [x, y] }]
  ask          { question, options: ["A", "B"], answer: "A", say: "why" }  a question before watching. The run
               waits for the answer. Use it for "predict first", not buttons or controls.
  sound        (c) => pitch in hertz, or { hz, volume }  adds a sound switch. Never use AudioContext.
  steps        [{ say: "What to do or notice", set: { control: value } }]  a guided path, 2 to 5 steps
  drag         [{ label, at: (c) => [x, y], move(c, x, y) { c.p.angle = ... } }]  a handle to pull, also with when
  tests        REQUIRED, at least one. [{ set: { control: value }, after: seconds, expect: { "Label": number } }]
               Labels are readout labels without the unit. Take the formula from the brief, not from your code,
               and write the number as arithmetic so that JavaScript works it out: 500 / (18 - 8).
               If something moves, give after: 2 or more and test a value that a formula gives at that time,
               such as a period, a total or a position. Never guess a number.

A const made inside one function does not exist in another. Read c.p where you need it, or put a helper
above sim(): const period = (c) => 2 * Math.PI * Math.sqrt(c.p.length / c.p.gravity);

Shapes, in view units. The last argument is always a style { color, width, fill, dash, opacity, label }:
  c.line(from, to)  c.arrow(from, to)  c.path(points)  c.polygon(points)  c.rect(corner, width, height)
  c.circle(center, radius)  c.ball(center, radius)  c.dot(point, { size })  c.spring(from, to)
  c.curve((x) => y, { from, to, under: true })  c.angle(center, radius, fromRadians, toRadians)
  c.trail("name", point)
  c.icon(point, "🚑", { size: 36 })  a ready picture of a car, person, ear, sun, house. size is in pixels.
      Vehicles and animals face left: add flip: true when they go right.
  3D: c.line, c.arrow, c.path, c.ball, c.dot, c.text with [x, y, z], c.box(center, [w, d, h]), c.surface((x, y) => z)
Colors: blue, orange, teal, yellow, pink, green, purple, red, ink, muted, gray.

Words. A picture full of words can't be read, and is refused:
  label: "torch"      in a shape's style names that shape in 1 to 4 words. The engine finds a free place beside it.
                      Always prefer this to c.text.
  c.text(point, "air")  names an area, 1 to 4 words.
  c.note("Some light escapes.")  a sentence. It is shown under the picture. One or two at a time.
  Numbers that change belong in readouts. Don't repeat them in the picture, unless they name an angle or a length.
  The axes already have numbers and names (view.xLabel, view.yLabel). Don't draw your own.

What makes it teach well: show the thing itself moving, not only a graph. Draw the forces, directions or parts
that explain it, each with a label. Make the main thing large: at least a tenth of the view. Pick a view that just
fits the drawing at the starting values; the camera steps back by itself for larger ones. Waves, roads and rays may
run out of the picture. Give each control a range where something interesting happens. Keep one color for one thing in
the drawing, the graphs and the text. Use controls for what the learner changes, not for showing or hiding words.

EXAMPLE, something that moves:
${SIM_EXAMPLE_MOTION}

EXAMPLE, a formula over space and time:
${SIM_EXAMPLE_FORMULA}

EXAMPLE, values fixed by a formula, nothing moves:
${SIM_EXAMPLE_CROSSING}`;
