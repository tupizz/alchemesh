//! The images of the patterns that the engine draws, such as wood and brick. Each one repeats without a seam.
//!
//! An image has 16 colours. Which of them a pixel has does not depend on the colour of the material, so a material of
//! another colour only gets another list of them.

use std::sync::OnceLock;

type At = [f32; 2];
type Rgb = [f32; 3];

/// What an image shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Drawing {
    /// The side of a board, whose grain goes up
    Grain,
    /// The end of a board, with the heart of the tree in the corner of the image
    Rings,
    /// Four bricks in each of eight rows, a joint over and before each
    Brick,
    /// Two tiles in each of two rows
    Tile,
    Marble,
    Leather,
    Fabric,
    /// The others have only spots.
    Concrete,
    Stone,
    Granite,
    Brushed,
}

/// Soft spots: how many across and up, and how much they change.
type Spots = (u16, u16, f32);

/// One drawing: its pixels across and up, how far its lines bend, how light it is, and the spots on it.
struct Recipe {
    pixels: [usize; 2],
    bends: &'static [Spots],
    light: f32,
    spots: &'static [Spots],
}

const fn square(bends: &'static [Spots], light: f32, spots: &'static [Spots]) -> Recipe {
    Recipe { pixels: [128, 128], bends, light, spots }
}

const RECIPES: [Recipe; 11] = [
    // A board cuts the rings at a flat angle here and at a steep one there, so their lines are far apart and near.
    Recipe {
        pixels: [256, 128],
        bends: &[(3, 1, 7.0), (5, 3, 3.0), (24, 6, 0.5)],
        light: 0.76,
        spots: &[(128, 5, 0.18), (256, 9, 0.18), (256, 24, 0.12), (4, 2, 0.08), (8, 4, 0.06)],
    },
    square(&[(3, 3, 0.8), (6, 6, 0.4), (12, 12, 0.2)], 0.66, &[(64, 64, 0.16)]),
    Recipe { pixels: [256, 128], bends: &[(32, 32, 0.0025)], light: 0.55, spots: &[(24, 16, 0.2), (48, 32, 0.1), (110, 80, 0.3)] },
    square(&[], 0.85, &[(5, 5, 0.1), (40, 40, 0.1)]),
    Recipe {
        pixels: [256, 256],
        bends: &[(5, 4, 1.0), (11, 13, 0.25), (27, 29, 0.08)],
        light: 0.88,
        spots: &[(5, 6, 0.07), (11, 13, 0.06), (23, 21, 0.05)],
    },
    square(&[(24, 24, 1.0), (37, 37, 0.8)], 0.9, &[(16, 16, 0.12), (64, 64, 0.2)]),
    square(&[], 0.9, &[(3, 32, 0.3), (32, 3, 0.3)]),
    square(&[], 0.78, &[(7, 7, 0.1), (17, 17, 0.15), (40, 40, 0.2), (64, 64, 0.3)]),
    square(&[], 0.76, &[(8, 7, 0.2), (17, 15, 0.4), (33, 33, 0.4), (64, 64, 0.3)]),
    square(&[], 0.72, &[(32, 32, 0.7), (64, 64, 0.8)]),
    square(&[], 0.78, &[(64, 2, 0.3), (128, 5, 0.4)]),
];

/// The first of the colours of a joint. The ones before it are of the brick.
const JOINT: f32 = 11.0;
const MORTAR: Rgb = [0.71, 0.675, 0.627];

impl Drawing {
    /// Which of the 16 colours a point has. The grit adds less than 1.
    fn tone(self, at: At) -> f32 {
        let Recipe { bends, light, spots, .. } = &RECIPES[self as usize];
        let bend = sum(at, bends, 0);
        let light = light + sum(at, spots, 8);
        match self {
            Self::Grain => 15.0 * (light - 0.26 * year(at[0] * 9.0 + bend)),
            Self::Rings => {
                // This is the distance to the heart, and it repeats with the image.
                let [x, y] = at.map(|part| 4.0 * part * (1.0 - part));
                15.0 * (light - 0.4 * year((x * x + y * y).sqrt() * 11.0 + bend))
            }
            Self::Brick => blocks(at, [0.88, 0.6], [0.22, 0.075, 0.01], bend, light),
            Self::Tile => blocks(at, [0.4, 0.4], [0.2, 0.2, 0.005], bend, light),
            Self::Marble => {
                // Long veins cross the image. Closed ones would make a shape that the eye finds in each repeat.
                let vein = |at: At| 2.0 * at[0] + 3.0 * at[1] + sum(at, bends, 0);
                let (here, step) = (vein(at), 0.004);
                // Where the bends change slowly a vein would become a dark spot, so its width is a real distance.
                let [across, up] = [vein([at[0] + step, at[1]]), vein([at[0], at[1] + step])].map(|near| (near - here) / step);
                let far = (here - here.round()).abs() / (across.hypot(up) + 0.6);
                let dark = (0.2 + 0.3 * sum(at, &[(5, 7, 1.0)], 20)).clamp(0.08, 0.24);
                15.0 * (light - dark * (1.0 - far / 0.007).max(0.0))
            }
            // The creases go where the spots are neither light nor dark.
            Self::Leather => 15.0 * (light - 0.35 * (1.0 - bend.abs() / 0.2).max(0.0)),
            Self::Fabric => {
                // One thread goes over the next, and is round.
                let [x, y] = at.map(|part| part * 32.0);
                let over = if (x as u32 + y as u32) % 2 == 0 { x } else { y };
                let side = 2.0 * over.fract() - 1.0;
                15.0 * (light - 0.35 * side * side)
            }
            _ => 15.0 * light,
        }
    }

    /// The 16 colours, for a base that is white when the colour of the material multiplies the image.
    fn colors(self, base: Rgb) -> [[u8; 3]; 16] {
        std::array::from_fn(|at| {
            let at = at as f32;
            let (color, light) = match self {
                Self::Brick | Self::Tile if at >= JOINT => (MORTAR, 0.8 + 0.06 * (at - JOINT)),
                Self::Brick => (base, 0.45 + 0.075 * at),
                Self::Tile => (base, 0.9 + 0.01 * at),
                _ => (base, (0.41 + 0.045 * at).min(1.0)),
            };
            color.map(|channel| (channel * light * 255.0).round() as u8)
        })
    }

    /// The rows of the image, two pixels in a byte.
    fn rows(self) -> &'static [u8] {
        static ROWS: [OnceLock<Vec<u8>>; RECIPES.len()] = [const { OnceLock::new() }; RECIPES.len()];
        ROWS[self as usize].get_or_init(|| {
            let [wide, high] = RECIPES[self as usize].pixels;
            let mut rows = Vec::with_capacity((wide / 2 + 1) * high);
            for y in 0..high {
                rows.push(0);
                for x in 0..wide {
                    let tone = self.tone([(x as f32 + 0.5) / wide as f32, (y as f32 + 0.5) / high as f32]) + hash(x as u32, y as u32, 77);
                    let tone = tone.clamp(0.0, 15.0) as u8;
                    if x % 2 == 0 {
                        rows.push(tone << 4);
                    } else if let Some(two) = rows.last_mut() {
                        *two |= tone;
                    }
                }
            }
            rows
        })
    }

    /// The image as a PNG file, for a material of this colour on a screen.
    pub fn png(self, base: Rgb) -> Vec<u8> {
        alchemesh_raster::indexed_png(RECIPES[self as usize].pixels, &self.colors(base), self.rows())
    }
}

/// A number from 0 to 1 that looks random and is always the same.
fn hash(x: u32, y: u32, seed: u32) -> f32 {
    let mut h = x.wrapping_mul(0x9E37_79B1) ^ y.wrapping_mul(0x85EB_CA77) ^ seed.wrapping_mul(0xC2B2_AE3D);
    h = (h ^ (h >> 15)).wrapping_mul(0x2C1B_3C6D);
    h = (h ^ (h >> 12)).wrapping_mul(0x297A_2D39);
    ((h ^ (h >> 15)) >> 8) as f32 / 16_777_216.0
}

/// What all these spots add at a point: as much above 0 as below it. The image after this one goes on with them.
fn sum(at: At, all: &[Spots], seed: u32) -> f32 {
    let mut sum = 0.0;
    for (seed, &(across, up, much)) in (seed..).zip(all) {
        let (across, up) = (u32::from(across), u32::from(up));
        let (x, y) = (at[0] * across as f32, at[1] * up as f32);
        let soft = |t: f32| t * t * (3.0 - 2.0 * t);
        let row = |y: u32| {
            let [one, other] = [0, 1].map(|next| hash((x as u32 + next) % across, y % up, seed));
            one + (other - one) * soft(x.fract())
        };
        let (low, high) = (row(y as u32), row(y as u32 + 1));
        sum += much * (low + (high - low) * soft(y.fract()) - 0.5);
    }
    sum
}

/// A year of a tree: light first, slowly darker, and then the next one.
fn year(rings: f32) -> f32 {
    let ring = rings - rings.floor();
    ring * ring * (10.0 * (1.0 - ring)).min(1.0)
}

/// Blocks in rows, each with a joint before and under it. Lengths are in metres: of the image, and of a block with its joint.
/// The first one of the next row starts at the middle of a brick, and at the edge of a tile.
fn blocks(at: At, [wide, high]: At, [long, tall, joint]: [f32; 3], bend: f32, light: f32) -> f32 {
    let y = at[1] * high + bend + high;
    let row = (y / tall) as u32;
    let up = y % tall;
    let shift = if long > tall * 1.5 { 0.5 * long * (row % 2) as f32 } else { 0.0 };
    let x = at[0] * wide + bend + wide + shift;
    let along = x % long;
    if up < joint || along < joint {
        return JOINT + 0.5 + 4.0 * light;
    }
    // Of many numbers, this one gives no row of bricks that is darker than the others: that would show on a large wall.
    let own = hash((x / long) as u32 % (wide / long + 0.5) as u32, row % (high / tall + 0.5) as u32, 41881) - 0.5;
    let to_edge = (up - joint).min(tall - up).min(along - joint).min(long - along);
    let worn = (1.0 - to_edge / 0.004).max(0.0);
    ((JOINT - 1.0) * (light + 0.4 * own - 0.25 * worn)).clamp(0.0, JOINT - 1.0)
}
