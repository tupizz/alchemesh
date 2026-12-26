/** A picture without its background, put on another one, looks as if it had been drawn there. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { cutOut } from "../../src/viewer/cutout.ts";

type Colour = [number, number, number];
/** What the renderer draws for a thing of this colour that hides this much of a background. */
const drawn = (colour: Colour, hides: number, background: number) => [...colour.map((value) => value * hides + background * (1 - hides)), 255];

function cut(colour: Colour, hides: number): Uint8ClampedArray {
  return cutPicture(drawn(colour, hides, 0), drawn(colour, hides, 255));
}

function cutPicture(onBlack: number[], onWhite: number[]): Uint8ClampedArray {
  const picture = Uint8ClampedArray.of(...onBlack.slice(0, 3), 255);
  cutOut(picture, Uint8ClampedArray.of(...onWhite.slice(0, 3), 255));
  return picture;
}

test("what is solid stays as it is, and where nothing is there is nothing", () => {
  assert.deepEqual([...cut([200, 30, 0], 1)], [200, 30, 0, 255]);
  assert.deepEqual([...cut([0, 0, 0], 1)], [0, 0, 0, 255]);
  assert.deepEqual([...cut([200, 30, 0], 0)], [0, 0, 0, 0]);
});

test("an edge and a glass have no halo on any background", () => {
  for (const hides of [0.25, 0.5, 0.75]) {
    for (const colour of [[255, 255, 255], [12, 90, 200], [0, 0, 0]] as Colour[]) {
      const [r, g, b, a] = cut(colour, hides);
      for (const background of [0, 128, 255]) {
        const wanted = drawn(colour, hides, background);
        [r, g, b].forEach((value, i) => {
          const got = (value * a) / 255 + background * (1 - a / 255);
          assert.ok(Math.abs(got - wanted[i]) <= 3, `${colour} at ${hides} on ${background}: ${got} and not ${wanted[i]}`);
        });
      }
    }
  }
});

test("on white, coloured glass has the colour that the renderer gives it there", () => {
  // Nothing of it is seen before black. Its colour is only in the light that comes through.
  const panes: Colour[] = [[236, 163, 55], [54, 82, 226], [236, 55, 55], [82, 191, 118], [224, 236, 224]];
  for (const onWhite of panes) {
    const [r, g, b, a] = cutPicture([4, 4, 4], onWhite);
    [r, g, b].forEach((value, i) => {
      const got = (value * a) / 255 + 255 - a;
      assert.ok(Math.abs(got - onWhite[i]) <= 2, `${onWhite}: ${got} and not ${onWhite[i]}`);
    });
  }
});
