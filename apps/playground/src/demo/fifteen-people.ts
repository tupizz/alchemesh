import { type Demo, edit, look, say, write } from "./demo.ts";

const BEN = `ben = person(pose="stand", height=heights[12], turn=-facing(12), at=spot(12), smile=0.3, build=0.4, shoulders=0.3, chest=0.6, waist=-0.4, hip_width=0.7, legs=0.3, arms=0.3, face=21, hair=(0.09, 0.07, 0.07), haircut="bob", eyes=(0.18, 0.11, 0.07), skin=(0.7, 0.49, 0.36), top=(0.63, 0.46, 0.69), trousers=(0.23, 0.25, 0.3))`;
const FLOOR = `floor = cyl(6.6, 0.1, z0=-0.1, segs=128) | move(3.3, 7.4, 0) | bevel(top_rim, 0.03, segs=3) | mat("floor", color=(0.62, 0.6, 0.57), roughness=0.9)`;

const PEOPLE = `units("m")
# Fifteen people on an arc, all turned to its middle
heights = [1.62, 1.84, 1.55, 1.74, 1.92, 1.5, 1.68, 1.78, 1.58, 1.88, 1.65, 1.71, 1.53, 1.96, 1.76]
# The middle of the arc looks to the light
def facing(i) = 24 + 5.75*(i - 7)
def spot(i, r=9, z=0) = (r*sin(rad(facing(i))), r*cos(rad(facing(i))), z)

ana = person(pose="wave", height=heights[0], turn=-facing(0), at=spot(0), smile=0.7, build=-0.5, shoulders=-0.4, chest=0.5, waist=-0.4, hip_width=0.6, legs=0.3, face=3, hair=(0.13, 0.08, 0.06), haircut="bob", eyes=(0.24, 0.14, 0.08), skin=(0.55, 0.37, 0.27), top=(0.82, 0.4, 0.28), trousers=(0.2, 0.24, 0.33))
leo = person(pose="stand", height=heights[1], turn=-facing(1), at=spot(1), smile=0.25, build=0.3, shoulders=0.8, chest=-0.6, waist=-0.1, hip_width=-0.3, legs=0.2, arms=0.2, face=17, hair=(0.07, 0.06, 0.06), haircut="close", eyes=(0.17, 0.1, 0.06), skin=(0.35, 0.23, 0.17), top=(0.24, 0.45, 0.53), trousers=(0.33, 0.31, 0.29))
mia = person(pose="cheer", height=heights[2], turn=-facing(2), at=spot(2), smile=0.3, build=0.8, shoulders=-0.2, chest=0.9, waist=0.5, hip_width=0.8, legs=-0.4, arms=-0.3, face=1, hair=(0.45, 0.43, 0.42), haircut="full", eyes=(0.3, 0.2, 0.12), skin=(0.84, 0.66, 0.56), top=(0.46, 0.32, 0.5), trousers=(0.22, 0.22, 0.26))
kai = person(pose="think", height=heights[3], turn=-facing(3), at=spot(3), smile=0.15, build=-0.8, shoulders=-0.2, chest=-0.5, waist=-0.6, hip_width=-0.4, legs=0.5, arms=0.4, face=8, hair=(0.06, 0.05, 0.05), haircut="short", eyes=(0.15, 0.09, 0.06), skin=(0.4, 0.26, 0.19), top=(0.88, 0.79, 0.54), trousers=(0.27, 0.36, 0.45))
zoe = person(pose="stand", height=heights[4], turn=-facing(4), at=spot(4), wink_left=0.9, smile=0.2, build=0.9, shoulders=0.7, chest=-0.4, waist=0.8, hip_width=0.1, arms=0.3, face=16, hair=(0.3, 0.24, 0.2), haircut="none", eyes=(0.28, 0.18, 0.11), skin=(0.74, 0.54, 0.42), top=(0.32, 0.43, 0.33), trousers=(0.36, 0.31, 0.26))
raj = person(pose="point", height=heights[5], turn=-facing(5), at=spot(5), smile=0.3, build=-0.1, shoulders=-0.6, chest=0.2, waist=0.1, hip_width=0.3, legs=-0.7, arms=-0.5, face=25, hair=(0.8, 0.79, 0.77), haircut="full", eyes=(0.33, 0.22, 0.14), skin=(0.8, 0.62, 0.52), top=(0.76, 0.5, 0.53), trousers=(0.3, 0.3, 0.36))
ida = person(pose="stand", height=heights[6], turn=-facing(6), at=spot(6), surprise=0.4, build=0.4, chest=1, waist=-0.1, hip_width=1, legs=0.1, face=4, hair=(0.5, 0.28, 0.14), haircut="short", eyes=(0.36, 0.4, 0.3), skin=(0.9, 0.74, 0.65), top=(0.87, 0.62, 0.23), trousers=(0.26, 0.2, 0.29))
tom = person(pose="stand", height=heights[7], turn=-facing(7), at=spot(7), smile=0.25, shoulders=0.5, chest=-0.7, waist=-0.5, hip_width=-0.6, legs=-0.3, arms=0.6, face=20, hair=(0.18, 0.12, 0.09), haircut="close", eyes=(0.26, 0.17, 0.1), skin=(0.78, 0.58, 0.44), top=(0.9, 0.9, 0.87), trousers=(0.23, 0.32, 0.43))
yara = person(pose="stand", height=heights[8], turn=-facing(8), at=spot(8), kiss=0.5, build=1, shoulders=0.2, chest=0.8, waist=0.4, hip_width=0.5, legs=-0.2, arms=0.1, face=23, hair=(0.2, 0.11, 0.07), haircut="bob", eyes=(0.21, 0.13, 0.08), skin=(0.62, 0.43, 0.32), top=(0.27, 0.51, 0.45), trousers=(0.2, 0.22, 0.26))
sol = person(pose="cheer", height=heights[9], turn=-facing(9), at=spot(9), shout=0.35, smile=0.3, build=-1, chest=-0.4, waist=-0.3, hip_width=-0.4, legs=0.9, arms=0.8, face=14, hair=(0.7, 0.54, 0.33), haircut="short", eyes=(0.34, 0.42, 0.48), skin=(0.92, 0.78, 0.7), top=(0.42, 0.48, 0.63), trousers=(0.43, 0.38, 0.32))
gil = person(pose="stand", height=heights[10], turn=-20 - facing(10), at=spot(10, 8.85), frown=0.3, build=0.1, shoulders=0.9, chest=-0.8, waist=0.2, hip_width=-0.8, legs=-0.5, arms=-0.2, face=13, hair=(0.05, 0.04, 0.04), haircut="none", eyes=(0.14, 0.08, 0.05), skin=(0.28, 0.18, 0.14), top=(0.74, 0.29, 0.27), trousers=(0.27, 0.28, 0.32))
eva = person(pose="think", height=heights[11], turn=-facing(11), at=spot(11), puff=0.4, build=-0.4, shoulders=-0.8, chest=0.4, hip_width=0.6, legs=0.6, arms=-0.5, face=11, hair=(0.52, 0.19, 0.09), haircut="full", eyes=(0.31, 0.24, 0.13), skin=(0.93, 0.76, 0.67), top=(0.35, 0.53, 0.39), trousers=(0.34, 0.32, 0.41))
${BEN}
lin = person(pose="stand", height=heights[13], turn=-facing(13), at=spot(13), smile=0.3, build=0.2, shoulders=-0.4, chest=-0.5, waist=0.5, hip_width=0.1, legs=-0.7, arms=-0.3, face=5, hair=(0.62, 0.61, 0.6), haircut="close", eyes=(0.29, 0.21, 0.14), skin=(0.85, 0.66, 0.55), top=(0.34, 0.38, 0.46), trousers=(0.48, 0.42, 0.34))
noa = person(pose="stand", height=heights[14], turn=-facing(14), at=spot(14), smile=0.25, build=0.6, shoulders=1, chest=-0.5, waist=-0.2, hip_width=0.2, legs=-0.1, arms=0.7, face=7, hair=(0.12, 0.08, 0.07), haircut="short", eyes=(0.2, 0.12, 0.08), skin=(0.48, 0.32, 0.24), top=(0.91, 0.54, 0.37), trousers=(0.22, 0.28, 0.36))

${FLOOR}
`;

const CAMERA = `
# All of them, along the row, a second with each face, and all of them again
def eyes(i) = 0.93*heights[i]
def visit(i) = 8.6 + 1.65*i
far = spot(7, -4.7, 1)
middle = spot(7, 7.6, 1.25)
def path(there, row, z, near, up) = concat([(0, there), (1.4, there), (3.2, spot(14, row, z)), (7.4, spot(0, row, z))], [(visit(i) + 1.1*k, spot(i, near, eyes(i) + up)) for i in range(15) for k in range(2)], [(35.4, there), (36, there)])
eye = animate(keys=path(far, 4.6, 1.3, 8.25, 0.07), ease="in_out")
look = animate(keys=path(middle, 9, 0.95, 8.9, 0.01), ease="in_out")
camera(eye=eye, target=look, fov=35)
`;

export const demo: Demo = {
  card: { second: 5 },
  // Along the row, and two of the faces
  clip: [[3.5, 6], [18.5, 20.9]],
  first: {
    answers: [
      write("On an arc nobody stands behind somebody else. Each of them gets a height, a pose and a face of their own.", PEOPLE),
      look(),
      say("There are 15 people, from 1.5 to 1.96 m tall, and each has a name in the script. Their bodies come from GNM, an open model of the human body by Google."),
    ],
    proof: [
      "len(heights) == 15",
      // The shortest, the tallest, and nobody beyond them
      "abs(heights[5] - 1.5) + abs(heights[13] - 1.96) + sum([max(0, 1.5 - h) + max(0, h - 1.96) for h in heights]) < 0.001",
    ],
  },
  then: [
    {
      ask: "Move the camera close to each face",
      answers: [
        edit(FLOOR, FLOOR + CAMERA),
        say("The camera goes along the row, stops at each face and ends where it began. Its button in the view looks through it, and a drag gives you your own view back."),
      ],
      proof: [],
      changes: [],
      camera: true,
    },
    {
      ask: "Give Ben a yellow top and a bigger smile",
      answers: [
        edit(BEN, `ben = person(pose="stand", height=heights[12], turn=-facing(12), at=spot(12), smile=0.8, build=0.4, shoulders=0.3, chest=0.6, waist=-0.4, hip_width=0.7, legs=0.3, arms=0.3, face=21, hair=(0.09, 0.07, 0.07), haircut="bob", eyes=(0.18, 0.11, 0.07), skin=(0.7, 0.49, 0.36), top=(0.95, 0.7, 0.12), trousers=(0.23, 0.25, 0.3))`),
        say("Only Ben changed. To keep this as a film, choose Download, then Video."),
      ],
      proof: [],
      changes: ["ben"],
    },
  ],
};
