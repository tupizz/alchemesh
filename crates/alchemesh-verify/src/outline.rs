//! What a GLB holds, for somebody who has to name one object of it.
use crate::compare::{compare, round, Edit};
use crate::glb::{Document, V3};
use crate::report::{plain, FileId, Status, LISTED};
use crate::{Request, Unit, Up, DEFAULT_TOLERANCE_M};
use serde::Serialize;
use std::fmt;

/// One object, in the axes and unit of the request it is meant for.
#[derive(Clone, Debug, Serialize)]
pub struct Object {
    /// Names from the root joined with `/`, as `node` of a request takes them.
    pub path: String,
    pub pivot: [f64; 3],
    /// Size along the world axes, with everything that hangs from the object.
    pub size: Option<[f64; 3]>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Outline {
    pub sha256: String,
    pub unit: Unit,
    pub up: Up,
    pub objects: Vec<Object>,
    /// Why no edit of this file can be verified. Empty is not an approval: every edit is
    /// still checked on its own.
    pub blocked: Vec<String>,
}

type Bounds = Option<(V3, V3)>;

fn around(a: Bounds, b: Bounds) -> Bounds {
    match (a, b) {
        (Some((low, high)), Some((l, h))) => Some((
            [0, 1, 2].map(|i| low[i].min(l[i])),
            [0, 1, 2].map(|i| high[i].max(h[i])),
        )),
        (one, other) => one.or(other),
    }
}

/// Lists the objects of a file, parents first. Writes nothing.
pub fn outline(bytes: &[u8], unit: Unit, up: Up) -> Result<Outline, String> {
    let frame = Request {
        node: String::new(),
        translation: [0.0; 3],
        unit,
        up,
        tolerance: DEFAULT_TOLERANCE_M / unit.metres(),
    };
    let parsed = Document::parse(bytes);
    // Compared with itself, a file fails only the checks that no edit of it could pass.
    let itself = compare(&frame, &parsed, &parsed, Edit::None);
    let doc = parsed?;
    let mut blocked: Vec<String> = Vec::new();
    for check in &itself.checks {
        if check.status == Status::Verified {
            continue;
        }
        let why = check.note.as_deref().unwrap_or(&check.property);
        let why = match check.role {
            "file" => why.to_owned(),
            _ => format!("{}: {why}", check.object),
        };
        if !blocked.contains(&why) {
            blocked.push(why);
        }
    }

    let mut bounds: Vec<Bounds> = doc
        .nodes
        .iter()
        .map(|node| {
            let mesh = doc.meshes[node.mesh?].as_ref().ok()?;
            let points = mesh.primitives.iter().flat_map(|p| &p.positions);
            points
                .map(|p| node.world.point(*p))
                .map(|p| Some((p, p)))
                .fold(None, around)
        })
        .collect();
    // Parents come before children, so going back hands every size up to the root.
    for at in (0..doc.nodes.len()).rev() {
        if let Some(parent) = doc.nodes[at].parent {
            bounds[parent] = around(bounds[parent], bounds[at]);
        }
    }
    let objects = doc.nodes.iter().enumerate().zip(bounds);
    let objects = objects
        .map(|((at, node), bounds)| Object {
            path: crate::compare::label(&doc.nodes, at),
            pivot: frame.to_request(node.world.origin).map(round),
            size: bounds.map(|(low, high)| {
                let (a, b) = (frame.to_request(low), frame.to_request(high));
                [0, 1, 2].map(|i| round((b[i] - a[i]).abs()))
            }),
        })
        .collect();
    Ok(Outline {
        sha256: FileId::of(bytes).sha256,
        unit,
        up,
        objects,
        blocked,
    })
}

impl fmt::Display for Outline {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        writeln!(f, "sha256 {}", self.sha256)?;
        write!(
            f,
            "pivots and sizes in {}, {:?} up; a size includes what hangs from the object",
            self.unit.name(),
            self.up
        )?;
        for object in &self.objects {
            let at = self.unit.point(object.pivot);
            write!(f, "\n{}  at {at}", plain(&object.path))?;
            if let Some(size) = object.size {
                let [x, y, z] = size.map(|v| self.unit.number(v));
                write!(f, "  size {x} x {y} x {z}")?;
            }
        }
        if !self.blocked.is_empty() {
            write!(f, "\nany edit of this file is refused, because of")?;
        }
        for why in self.blocked.iter().take(LISTED) {
            write!(f, "\n- {}", plain(why))?;
        }
        if self.blocked.len() > LISTED {
            write!(f, "\n- and {} more", self.blocked.len() - LISTED)?;
        }
        Ok(())
    }
}
