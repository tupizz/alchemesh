//! Reads what `scripts/person_pack.py` writes.
//!
//! The file has the person's left half. This makes the other half and turns the axes of GNM, with y up
//! and z forward, into the ones of a scene.

use std::collections::BinaryHeap;

use alchemesh_geometry::math::Vec3;
use alchemesh_raster::{crc32, inflate_raw};

use crate::{fold, Body, Direction, Haircut, Joint, Moves, Twist, MOST_JOINTS};

const MAGIC: &[u8] = b"PERSON\x00\x03";
/// The pack opens to about 2 MB, so a damaged size cannot ask for much memory.
const MOST_BYTES: usize = 1 << 24;

/// Added to the region of a face of hair that lies over an ear.
const COVERS: u8 = 128;

/// What is wrong with a file. A `String` at each number that is read makes the module larger.
type Damage = &'static str;

struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, count: usize) -> Result<&'a [u8], Damage> {
        let (part, rest) = self.0.split_at_checked(count).ok_or("the file of the person ends early")?;
        self.0 = rest;
        Ok(part)
    }

    fn byte(&mut self) -> Result<u8, Damage> {
        Ok(self.take(1)?[0])
    }

    fn size(&mut self) -> Result<usize, Damage> {
        Ok(self.u32()? as usize)
    }

    fn u32(&mut self) -> Result<u32, Damage> {
        let part = self.take(4)?;
        Ok(u32::from_le_bytes([part[0], part[1], part[2], part[3]]))
    }

    fn number(&mut self) -> Result<f64, Damage> {
        Ok(f64::from(f32::from_bits(self.u32()?)))
    }

    fn point(&mut self) -> Result<Vec3, Damage> {
        Ok(upright([self.number()?, self.number()?, self.number()?]))
    }

    fn text(&mut self) -> Result<String, Damage> {
        let size = usize::from(self.byte()?);
        String::from_utf8(self.take(size)?.to_vec()).map_err(|_| "the file of the person has a damaged name")
    }

    /// Whole numbers with the sign in the lowest bit: first all the low bytes, then all the high ones.
    fn planes(&mut self, count: usize) -> Result<Vec<i32>, Damage> {
        let (low, high) = (self.take(count)?, self.take(count)?);
        let whole = |(low, high): (&u8, &u8)| {
            let folded = i32::from(u16::from_le_bytes([*low, *high]));
            (folded >> 1) ^ -(folded & 1)
        };
        Ok(low.iter().zip(high).map(whole).collect())
    }

    /// Places in whole steps, each as its difference from a guess.
    fn steps(&mut self, guesses: &[[usize; 3]]) -> Result<[Vec<i32>; 3], Damage> {
        let mut axes = [Vec::new(), Vec::new(), Vec::new()];
        for axis in &mut axes {
            let mut whole = self.planes(guesses.len())?;
            for (at, [a, b, c]) in guesses.iter().enumerate().skip(1) {
                whole[at] += whole[*a] + whole[*b] - whole[*c];
            }
            *axis = whole;
        }
        Ok(axes)
    }

    /// The way of each vertex of one half.
    fn ways(&mut self, guesses: &[[usize; 3]]) -> Result<Vec<Way>, Damage> {
        let [x, y, z] = self.steps(guesses)?;
        let mut ways = Vec::with_capacity(guesses.len());
        for at in 0..guesses.len() {
            ways.push([x[at] as i16, -z[at] as i16, y[at] as i16]);
        }
        Ok(ways)
    }

    fn points(&mut self, count: usize) -> Result<Vec<Vec3>, Damage> {
        let mut points = Vec::with_capacity(count);
        for _ in 0..count {
            points.push(self.point()?);
        }
        Ok(points)
    }
}

/// From y up and z forward to z up and -y forward.
fn upright([x, y, z]: [f64; 3]) -> Vec3 {
    Vec3::new(x, -z, y)
}

type Way = [i16; 3];

/// The ways of one half, and then those of the other one, which is written as if it were this one.
#[inline(never)]
fn both_halves(sides: &[usize], left: &[Way], right: &[Way]) -> Vec<Way> {
    let mut ways = left.to_vec();
    for side in sides {
        let [x, y, z] = right[*side];
        ways.push([x.wrapping_neg(), y, z]);
    }
    ways
}

fn across(p: Vec3) -> Vec3 {
    Vec3::new(-p.x, p.y, p.z)
}

/// For every vertex three earlier ones, so that the first two less the third are near it: the other
/// corners of its first face, or one vertex three times.
fn guesses(quads: &[[u32; 4]], count: usize) -> Vec<[usize; 3]> {
    let mut found: Vec<[usize; 3]> = Vec::with_capacity(count);
    for quad in quads {
        for k in 0..4 {
            let at = |step: usize| quad[(k + step) % 4] as usize;
            let new = at(0);
            if new < found.len() {
                continue;
            }
            let (before, opposite, after) = (at(3), at(2), at(1));
            found.push(if before.max(opposite).max(after) < new {
                [before, after, opposite]
            } else {
                [[before, after].into_iter().find(|near| *near < new).unwrap_or(new.saturating_sub(1)); 3]
            });
        }
    }
    for at in found.len()..count {
        found.push([at.saturating_sub(1); 3]);
    }
    found
}

pub(crate) fn read(file: &[u8]) -> Result<Body, Damage> {
    let packed = file.strip_prefix(MAGIC).ok_or("this is not the file of a person")?;
    let mut head = Reader(packed);
    let (size, sum) = (head.size()?, head.u32()?);
    if size > MOST_BYTES {
        return Err("the file of the person is damaged");
    }
    let data = inflate_raw(head.0, size).map_err(|_| "the file of the person is damaged")?;
    if data.len() != size || crc32(&[&data]) != sum {
        return Err("the file of the person is damaged");
    }
    let mut body = Body::default();
    fill(&mut body, Reader(&data))?;
    Ok(body)
}

/// Each part goes into the body as it is read, so that there is one thing to put away where a file ends early.
/// With all of them on their own the module is larger.
fn fill(body: &mut Body, mut from: Reader) -> Result<(), Damage> {
    let Body { joints, bones: all_bones, twists, folds, verts, quads, regions, region_of, weights, taller, proportions, haircuts, face_parts, mixes, expressions } = body;
    for _ in 0..from.byte()? {
        let name = from.text()?;
        let parent = Some(usize::from(from.byte()?)).filter(|parent| *parent < joints.len());
        joints.push(Joint { name, parent, at: from.point()? });
    }
    let bones = usize::from(from.byte()?);
    for _ in 0..from.byte()? {
        let [bone, follows, twisted] = [from.byte()?, from.byte()?, from.byte()?].map(usize::from);
        twists.push(Twist { bone, follows, twisted, share: f64::from(from.byte()?) / 4.0 });
    }
    let twin_bones = from.take(bones)?;

    let (count, inner, crossing) = (from.size()?, from.size()?, from.size()?);
    let behind = from.planes(4 * inner)?;
    let mut newest = 0;
    let mut left = vec![[0; 4]; inner];
    for (corner, behind) in left.iter_mut().flatten().zip(behind) {
        *corner = (newest - behind) as u32;
        newest = newest.max(newest - behind + 1);
    }
    let mut both = Vec::new();
    for _ in 0..crossing {
        both.push([from.u32()?, from.u32()?, from.u32()?, from.u32()?]);
    }
    region_of.extend_from_slice(from.take(inner)?);
    let crossing_regions = from.take(crossing)?;
    let middle = from.take(count.div_ceil(8))?;
    for _ in 0..from.byte()? {
        regions.push(from.text()?);
    }

    // The vertices of the other half come after this one, without the ones on the line between them.
    let sides: Vec<usize> = (0..count).filter(|at| middle[at / 8] >> (at % 8) & 1 == 0).collect();
    let mut twin: Vec<u32> = (0..count as u32).collect();
    for (at, side) in sides.iter().enumerate() {
        twin[*side] = (count + at) as u32;
    }
    quads.extend(&left);
    for [a, b, c, d] in &left {
        quads.push([d, c, b, a].map(|corner| twin[*corner as usize]));
    }
    quads.extend(both);
    region_of.extend_from_within(..);
    region_of.extend_from_slice(crossing_regions);
    close(quads, region_of);

    let guesses = guesses(&left, count);

    let step = from.number()?;
    let [x, y, z] = from.steps(&guesses)?;
    verts.extend((0..count).map(|at| upright([x[at], y[at], z[at]].map(|whole| f64::from(whole) * step))));
    for side in &sides {
        verts.push(across(verts[*side]));
    }
    let whole = |step: f64, left: &[Way], right: &[Way]| Moves { step, ways: both_halves(&sides, left, right) };

    let (of, parts) = (from.take(MOST_JOINTS * count)?, from.take(MOST_JOINTS * count)?);
    weights.extend((0..count).map(|at| std::array::from_fn(|k| (of[k * count + at], parts[k * count + at]))));
    for side in &sides {
        weights.push(weights[*side].map(|(bone, part)| (twin_bones[usize::from(bone)], part)));
    }

    let direction = |from: &mut Reader, step: f64| {
        let joints = from.points(joints.len())?;
        let half = from.ways(&guesses)?;
        Ok::<_, Damage>(Direction { moves: whole(step, &half, &half), joints })
    };
    let step = from.number()?;
    *taller = direction(&mut from, step)?;

    for _ in 0..from.byte()? {
        let (name, kind, step) = (from.text()?, from.byte()?, from.number()?);
        let half = from.ways(&guesses)?;
        if kind == 0 {
            expressions.push((name, whole(step, &half, &half)));
            continue;
        }
        let other = if kind == 1 { vec![[0; 3]; count] } else { from.ways(&guesses)? };
        expressions.push(([&name, "_left"].concat(), whole(step, &half, &other)));
        expressions.push(([&name, "_right"].concat(), whole(step, &other, &half)));
    }

    // The parts of a face have it too.
    let proportion_step = from.number()?;
    for _ in 0..from.byte()? {
        proportions.push((from.text()?, direction(&mut from, proportion_step)?));
    }
    let step = from.number()?;
    for _ in 0..from.byte()? {
        let (name, mut regions) = (from.text()?, from.take(inner)?.to_vec());
        regions.extend_from_within(..);
        regions.extend_from_slice(from.take(crossing)?);
        let half = from.ways(&guesses)?;
        let mut over_ears = Vec::new();
        for (region, quad) in regions.iter_mut().zip(&*quads).filter(|(region, _)| **region >= COVERS) {
            *region -= COVERS;
            over_ears.push(*quad);
        }
        haircuts.push(Haircut { name, moves: whole(step, &half, &half), regions, over_ears });
    }
    for _ in 0..from.byte()? {
        face_parts.push(direction(&mut from, proportion_step)?);
    }
    let faces = usize::from(from.byte()?);
    let step = from.number()?;
    mixes.extend(from.take(faces * face_parts.len())?.iter().map(|share| f64::from(*share as i8) * step));
    *folds = fold::folds(joints, bones, twists, verts, weights);
    let mut bones = bones + folds.len();
    // The skin of a joint that shares out its own twist gets a bone beside it. What the joint carries still goes with the joint.
    for Twist { bone, .. } in twists.iter_mut().filter(|twist| twist.bone < joints.len()) {
        for (follows, _) in weights.iter_mut().flatten().filter(|(follows, _)| usize::from(*follows) == *bone) {
            *follows = bones as u8;
        }
        *bone = bones;
        bones += 1;
    }
    *all_bones = bones;
    Ok(())
}

/// Closes the eyes and the mouth, which the model leaves open inside of the head where nobody looks. A part
/// of a scene is a solid. Each opening gets faces from one of its edges to the opposite one, without new vertices.
fn close(quads: &mut Vec<[u32; 4]>, region_of: &mut Vec<u8>) {
    let edges = |quad: &[u32; 4]| [(quad[0], quad[1]), (quad[1], quad[2]), (quad[2], quad[3]), (quad[3], quad[0])];
    // The heap sorts them with a tenth of the code of `sort_unstable`.
    let all = quads.iter().flat_map(edges).collect::<BinaryHeap<(u32, u32)>>().into_sorted_vec();
    // Along the opening, against the edge of the face that is there.
    let mut open = Vec::new();
    for (quad, region) in quads.iter().zip(region_of.iter()) {
        for (a, b) in edges(quad) {
            if all.binary_search(&(b, a)).is_err() {
                open.push((b, a, *region));
            }
        }
    }
    while let Some(&(first, _, region)) = open.iter().min() {
        let mut ring = vec![first];
        while let Some(at) = open.iter().position(|(from, ..)| *from == ring[ring.len() - 1]) {
            ring.push(open.remove(at).1);
        }
        ring.pop();
        for near in 0..(ring.len() / 2).saturating_sub(1) {
            let far = ring.len() - 1 - near;
            quads.push([ring[near], ring[near + 1], ring[far - 1], ring[far]]);
            region_of.push(region);
        }
    }
}
