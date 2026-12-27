//! Reads what `scripts/person_pack.py` writes.
//!
//! The file has the person's left half. This makes the other half and turns the axes of GNM, with y up
//! and z forward, into the ones of a scene.

use std::collections::BinaryHeap;

use alchemesh_geometry::math::Vec3;
use alchemesh_raster::{crc32, inflate_raw};

use crate::{fold, Body, Joint, Moves, Twist, MOST_JOINTS};

const MAGIC: &[u8] = b"PERSON\x00\x01";
/// The pack opens to about 2 MB, so a damaged size cannot ask for much memory.
const MOST_BYTES: usize = 1 << 24;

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

    /// Places in steps of one size, each as its difference from a guess.
    fn places(&mut self, guesses: &[[usize; 3]], step: f64) -> Result<Vec<Vec3>, Damage> {
        let mut axes = [Vec::new(), Vec::new(), Vec::new()];
        for axis in &mut axes {
            let mut whole = self.planes(guesses.len())?;
            for (at, [a, b, c]) in guesses.iter().enumerate().skip(1) {
                whole[at] += whole[*a] + whole[*b] - whole[*c];
            }
            *axis = whole;
        }
        let [x, y, z] = &axes;
        Ok((0..guesses.len()).map(|at| upright([x[at], y[at], z[at]].map(|whole| f64::from(whole) * step))).collect())
    }
}

/// From y up and z forward to z up and -y forward.
fn upright([x, y, z]: [f64; 3]) -> Vec3 {
    Vec3::new(x, -z, y)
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
    found.extend((found.len()..count).map(|at| [at.saturating_sub(1); 3]));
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
    let mut from = Reader(&data);

    let mut joints = Vec::new();
    for _ in 0..from.byte()? {
        let name = from.text()?;
        let parent = Some(usize::from(from.byte()?)).filter(|parent| *parent < joints.len());
        joints.push(Joint { name, parent, at: from.point()? });
    }
    let bones = usize::from(from.byte()?);
    let mut twists = Vec::new();
    for _ in 0..from.byte()? {
        let [bone, follows, twisted] = [from.byte()?, from.byte()?, from.byte()?].map(usize::from);
        twists.push(Twist { bone, follows, twisted, share: f64::from(from.byte()?) / 4.0 });
    }
    let twin_bones = from.take(bones)?;

    let (count, inner, crossing) = (from.size()?, from.size()?, from.size()?);
    let mut newest = 0;
    let corners = from.planes(4 * inner)?.into_iter().map(|behind| {
        let corner = (newest - behind) as u32;
        newest = newest.max(newest - behind + 1);
        corner
    });
    let corners: Vec<u32> = corners.collect();
    let left: Vec<[u32; 4]> = corners.chunks_exact(4).map(|quad| [quad[0], quad[1], quad[2], quad[3]]).collect();
    let mut both = Vec::new();
    for _ in 0..crossing {
        both.push([from.u32()?, from.u32()?, from.u32()?, from.u32()?]);
    }
    let (mut region_of, crossing_regions) = (from.take(inner)?.to_vec(), from.take(crossing)?);
    let middle = from.take(count.div_ceil(8))?;
    let mut regions = Vec::new();
    for _ in 0..from.byte()? {
        regions.push(from.text()?);
    }

    // The vertices of the other half come after this one, without the ones on the line between them.
    let sides: Vec<usize> = (0..count).filter(|at| middle[at / 8] >> (at % 8) & 1 == 0).collect();
    let mut twin: Vec<u32> = (0..count as u32).collect();
    for (at, side) in sides.iter().enumerate() {
        twin[*side] = (count + at) as u32;
    }
    let mut quads = left.clone();
    quads.extend(left.iter().map(|[a, b, c, d]| [d, c, b, a].map(|corner| twin[*corner as usize])));
    quads.extend(both);
    region_of.extend_from_within(..);
    region_of.extend_from_slice(crossing_regions);
    close(&mut quads, &mut region_of);

    let whole = |left: &[Vec3], right: &[Vec3]| Moves(left.iter().copied().chain(sides.iter().map(|side| across(right[*side]))).collect());
    let guesses = guesses(&left, count);

    let step = from.number()?;
    let half = from.places(&guesses, step)?;
    let Moves(verts) = whole(&half, &half);

    let (of, parts) = (from.take(MOST_JOINTS * count)?, from.take(MOST_JOINTS * count)?);
    let follows = |at: usize| std::array::from_fn(|k| (of[k * count + at], parts[k * count + at]));
    let mut weights: Vec<[(u8, u8); MOST_JOINTS]> = (0..count).map(follows).collect();
    weights.extend(sides.iter().map(|side| follows(*side).map(|(bone, part)| (twin_bones[usize::from(bone)], part))));

    let step = from.number()?;
    let taller_joints = joints.iter().map(|_| from.point()).collect::<Result<_, _>>()?;
    let half = from.places(&guesses, step)?;
    let taller = whole(&half, &half);

    let mut expressions = Vec::new();
    for _ in 0..from.byte()? {
        let (name, kind, step) = (from.text()?, from.byte()?, from.number()?);
        let half = from.places(&guesses, step)?;
        if kind == 0 {
            expressions.push((name, whole(&half, &half)));
            continue;
        }
        let other = if kind == 1 { vec![Vec3::ZERO; count] } else { from.places(&guesses, step)? };
        expressions.push((format!("{name}_left"), whole(&half, &other)));
        expressions.push((format!("{name}_right"), whole(&other, &half)));
    }
    let folds = fold::folds(&joints, bones, &twists, &mut weights);
    let mut bones = bones + folds.len();
    // The skin of a joint that shares out its own twist gets a bone beside it. What the joint carries still goes with the joint.
    for Twist { bone, .. } in twists.iter_mut().filter(|twist| twist.bone < joints.len()) {
        for (follows, _) in weights.iter_mut().flatten().filter(|(follows, _)| usize::from(*follows) == *bone) {
            *follows = bones as u8;
        }
        *bone = bones;
        bones += 1;
    }
    Ok(Body { joints, bones, twists, folds, verts, quads, regions, region_of, weights, taller, taller_joints, expressions })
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
        open.extend(edges(quad).into_iter().filter(|(a, b)| all.binary_search(&(*b, *a)).is_err()).map(|(a, b)| (b, a, *region)));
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
