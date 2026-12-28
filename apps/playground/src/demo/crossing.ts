import { type Demo, edit, look, say, write } from "./demo.ts";

const WAY = `way = [("walk", edge), ("turn", 50), ("turn", -100), ("stop", 0.3), ("walk", over), ("wave", 2.4), ("walk", start), ("turn", 180)]`;

const STREET = `units("m")
height = 1.7
start = (-2.1, -0.2, 0)
edge = (-1.5, -0.2, 0)
over = (1.75, -0.2, 0)
box_side = (2.1, -1.2, 0)
# Look both ways, cross, wave, and come back, so the loop has no jump
${WAY}
ana = person(height=height, turn=90, at=start, moves=way, smile=0.3, face=1, haircut="bob", hair=(0.09, 0.05, 0.03), skin=(0.55, 0.36, 0.25), top=(0.95, 0.68, 0.1), trousers=(0.12, 0.18, 0.33))

# The street is level, so nobody trips on a kerb
def iron(m) = m | mat("iron", color=(0.07, 0.09, 0.09), metallic=0.6, roughness=0.45)
street = box(2.6, 3.8, 0.12, z0=-0.12) | mat("asphalt", color=(0.12, 0.125, 0.135), roughness=0.95)
stripes = [box(0.3, 1.7, 0.01, at=(-1.05 + 0.525*i, -0.2, 0)) for i in range(5)] | mat("white paint", color=(0.9, 0.9, 0.87), roughness=0.8)
pavement = box(1.5, 3.8, 0.12, z0=-0.12) | move(2.05, 0, 0) | mirror(x) | mat("stone", color=(0.62, 0.6, 0.56), roughness=0.9)
kerb = box(0.12, 3.8, 0.124, z0=-0.12) | move(1.36, 0, 0) | mirror(x) | mat("pale stone", color=(0.8, 0.78, 0.73), roughness=0.85)

# A bus stop to reach
shelter = box(1.3, 0.05, 0.05, z0=0) | move(2.05, 1.55, 0)
  | add([box(0.05, 0.05, 2.2, z0=0, at=(x, y, 0)) for x in [1.43, 2.67] for y in [0.75, 1.55]])
  | iron()
roof = box(1.5, 1.1, 0.07, z0=2.2) | bevel(sharp, 0.02, segs=2) | move(2.05, 1.12, 0) | mat("red enamel", color=(0.72, 0.1, 0.08), roughness=0.35)
glass = box(1.2, 0.015, 1.7, z0=0.3) | move(2.05, 1.55, 0) | mat("glass", color=(0.75, 0.88, 0.9, 0.35), alpha=0.35, roughness=0.05)
seat = box(1.05, 0.34, 0.05, at=(2.05, 1.3, 0.42)) | bevel(sharp, 0.015, segs=2) | mat("oak", color=(0.55, 0.34, 0.17), roughness=0.6)
legs = [box(0.05, 0.28, 0.4, z0=0, at=(x, 1.3, 0)) for x in [1.7, 2.4]] | iron()

# A tree and a post box
trunk = cone(0.09, 0.05, 1.5, segs=24, z0=0) | move(-2.2, 1.1, 0) | mat("bark", color=(0.33, 0.22, 0.14), roughness=0.95)
leaves = smooth_add(sphere(0.55, at=(-2.2, 1.1, 1.95)), sphere(0.42, at=(-1.85, 1.0, 1.7)), 0.1) | mat("leaves", color=(0.22, 0.42, 0.14), roughness=0.9)
post_box = cyl(0.17, 1.15, segs=64, z0=0) | bevel(top_rim, 0.05, segs=4) | add(cyl(0.2, 0.08, segs=64, z0=0)) | cut(box(0.2, 0.2, 0.03, at=(0, -0.17, 0.92))) | move(2.5, -0.15, 0) | mat("post red", color=(0.72, 0.1, 0.08), roughness=0.35)
`;

export const demo: Demo = {
  first: {
    answers: [
      write("The walk ends where it starts, facing the same way, so it can play again and again without a jump.", STREET),
      look(),
      say("Ana is 1.7 m tall, looks both ways, crosses 2.6 m of street, waves and walks back. The bar under the view stops the walk or moves it to any moment."),
    ],
    proof: ["height == 1.7", "abs(size_x(street) - 2.6) < 0.001"],
  },
  then: [
    {
      ask: "Go past the post box, and wave at us from there",
      answers: [
        edit(WAY, `way = [("walk", edge), ("turn", 50), ("turn", -100), ("stop", 0.3), ("walk", over), ("walk", box_side), ("wave", 2.4), ("walk", over), ("walk", start), ("turn", 180)]`),
        look(),
        say("Ana now turns at the kerb, passes the post box and waves this way. The path is one line of the script, and nothing else changed."),
      ],
      proof: [],
      changes: ["ana"],
    },
    {
      ask: "Make Ana 1.9 m tall, with a green top and light trousers",
      answers: [
        edit("height = 1.7", "height = 1.9"),
        edit("top=(0.95, 0.68, 0.1), trousers=(0.12, 0.18, 0.33)", "top=(0.1, 0.45, 0.42), trousers=(0.85, 0.8, 0.7)"),
        say("Done, on the same path. To keep the walk as a film, choose Download, then Video."),
      ],
      proof: ["height == 1.9"],
      changes: ["ana"],
    },
  ],
};
