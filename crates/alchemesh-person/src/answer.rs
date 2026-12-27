//! What a script asks for and what it gets, as text and bytes.
//!
//! The engine does not know how a person looks. It asks its host for `height=1.7;pose=sit;smile=0.6`, and
//! the host answers with [`Body::answer`]: the same in a page, in the npm package and in the programs.
//!
//! The answer is `PERSON`, a zero, the version, three counts (vertices, faces, regions) and then the
//! names of the regions, each with its length in one byte, the vertices as three `f32`, the faces as four
//! `u32` and the region of each face in one byte. A question that has no answer gets the reason as text.

use alchemesh_geometry::math::Vec3;

use crate::{Body, Pose, Shape};

/// The face of someone at rest: a little of a smile, a smooth forehead and a closed mouth. The body as drawn
/// frowns. An expression takes its place as it grows.
const CALM: [(&str, f64); 3] = [("smile", 0.3), ("frown", -0.8), ("shout", -0.1)];

const START: &[u8] = b"PERSON\0\x01";

impl Body {
    /// The mesh of a person, or the text that says why there is none.
    #[must_use]
    pub fn answer(&self, asked: &str) -> Vec<u8> {
        self.person(asked).map_or_else(String::into_bytes, |verts| self.written(&verts))
    }

    /// The person that `asked` describes, in metres and with the lowest point at z = 0.
    fn person(&self, asked: &str) -> Result<Vec<Vec3>, String> {
        let mut shape = Shape::default();
        let mut pose = "stand";
        for (name, value) in asked.split(';').filter_map(|pair| pair.split_once('=')) {
            let number = || value.parse::<f64>().map_err(|_| format!("'{name}' is a number, and this one is '{value}'"));
            match name {
                "pose" => pose = value,
                "height" => shape.height = number()?,
                _ => shape.face.push((name.to_string(), number()?)),
            }
        }
        let pose = Pose::named(self, pose)?;
        self.check(&shape)?;
        let calm = 1.0 - shape.face.iter().map(|(_, share)| *share).fold(0.0, f64::max);
        let asked = shape.face.iter().map(|(name, share)| (&**name, *share));
        let shaped = self.shaped(shape.height, asked.chain(CALM.map(|(name, share)| (name, share * calm))));
        let mut verts = self.bend(&shaped, &self.motions(&shaped, &pose));
        let floor = verts.iter().map(|p| p.z).fold(f64::MAX, f64::min);
        for p in &mut verts {
            p.z -= floor;
        }
        Ok(verts)
    }

    fn written(&self, verts: &[Vec3]) -> Vec<u8> {
        let mut out = START.to_vec();
        for count in [verts.len(), self.quads.len(), self.regions.len()] {
            out.extend((count as u32).to_le_bytes());
        }
        for region in &self.regions {
            out.push(region.len() as u8);
            out.extend(region.as_bytes());
        }
        out.extend(verts.iter().flat_map(|p| p.to_array()).flat_map(|c| (c as f32).to_le_bytes()));
        out.extend(self.quads.iter().flatten().flat_map(|v| v.to_le_bytes()));
        out.extend(&self.region_of);
        out
    }
}
