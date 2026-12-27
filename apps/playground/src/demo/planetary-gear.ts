import { type Demo, edit, look, say, write } from "./demo.ts";

const GEAR = `units("mm")
m = 1.5
sun_t = 20
planet_t = 20
ring_t = sun_t + 2*planet_t
planets = 4
seconds = 12

# One turn of the arm. The teeth decide how far everything else goes
arm_turn = animate(0, 360, seconds=seconds)
sun_turn = arm_turn*(1 + ring_t/sun_t)
planet_turn = arm_turn*(1 - ring_t/planet_t)
arm_r = m*(sun_t + planet_t)/2
step = 360/planets

# The ring is what a gear of 60 teeth leaves when it is cut out, with a little air
ring = cyl(54, 16, z0=0, segs=120)
  | cut(gear(ring_t, module=m, h=40) | scale(1.008, 1.008, 1) | rot(0, 0, 180/ring_t))
  | cut(cyl(1.7, 40, segs=24), at=[(50.5*cos(rad(60*i + 30)), 50.5*sin(rad(60*i + 30)), 0) for i in range(6)])
  | mat("blue steel", color=(0.16, 0.2, 0.27), metallic=0.85, roughness=0.34)

arm = cyl(arm_r + 7, 3, z0=1, segs=96)
  | add(cyl(3.9, 16.5, z0=2, segs=32), at=[(arm_r*cos(rad(step*i)), arm_r*sin(rad(step*i)), 0) for i in range(planets)])
  | mat("red enamel", color=(0.78, 0.16, 0.12), roughness=0.3)
  | rot(0, 0, arm_turn)

_planet = gear(planet_t, module=m, h=11, bore=4, z0=5)
  | mat("steel", color=(0.78, 0.8, 0.82), metallic=1, roughness=0.26)
planet = inst(_planet, at=[(arm_r*cos(rad(step*i + arm_turn)), arm_r*sin(rad(step*i + arm_turn)), 0) for i in range(planets)], rot=[(0, 0, 9 - 2*step*i + planet_turn) for i in range(planets)])

sun = gear(sun_t, module=m, h=11, z0=5)
  | add(cyl(6, 22, z0=14, segs=48))
  | add(cyl(11, 9, z0=30, segs=10))
  | mat("brass", color=(0.9, 0.68, 0.3), metallic=1, roughness=0.22)
  | rot(0, 0, sun_turn)
`;

const STEEL = `mat("blue steel", color=(0.16, 0.2, 0.27), metallic=0.85, roughness=0.34)`;

export const demo: Demo = {
  first: {
    answers: [
      write("The ring stands still, so the ratio is 1 + ring teeth / sun teeth. With 60 and 20 teeth that is 4.", GEAR),
      look(),
      say("The brass gear turns 4 times for each turn of the red arm. It moves in a loop of 12 seconds, and a GLB file keeps the motion."),
    ],
    proof: ["1 + ring_t/sun_t == 4", "sun_turn == 4*arm_turn", "seconds == 12"],
  },
  then: [
    {
      ask: "Can it have five of the small gears?",
      answers: [
        edit("planets = 4", "planets = 5"),
        say("Yes, 5 fit, and their teeth pass each other with 2.3 mm between them. The arm got a pin for each one."),
      ],
      proof: ["planets == 5", "abs(2*arm_r*sin(rad(180/planets)) - m*(planet_t + 2) - 2.3) < 0.05"],
    },
    {
      ask: "Make the ring clear, so I can see the teeth",
      answers: [
        edit(STEEL, `mat("clear plastic", color=(0.75, 0.88, 0.95), transmission=0.95, roughness=0.04)`),
        say("The ring is clear plastic now, and nothing else changed."),
      ],
      proof: [],
      changes: ["ring"],
    },
  ],
};
