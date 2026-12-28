//! Checks a saved GLB against the file it was edited from.
//!
//! The question it answers: did this node move as requested, in the file the next editor
//! will open, and is everything else where and how it was? The scope is one world-space
//! translation of one node (with whatever hangs from it) in a static GLB.
//!
//! The candidate is always judged against the original. A control, the same export without
//! the edit, only tells whether a loss comes from the export or from the edit.
mod compare;
mod glb;
mod outline;
mod report;
mod single;

pub use outline::{outline, Object, Outline};
pub use report::{plain, Check, Comparison, FileId, Files, Moved, Report, Source, Status};

use compare::Edit;
use glb::{Document, V3};
use serde::{Deserialize, Serialize};

/// Length unit of a request and of the numbers in its report.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Unit {
    M,
    Cm,
    Mm,
    Um,
    In,
    Ft,
}

impl Unit {
    pub const NAMES: &'static str = "m, cm, mm, um, in, ft";

    pub fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "m" => Self::M,
            "cm" => Self::Cm,
            "mm" => Self::Mm,
            "um" => Self::Um,
            "in" => Self::In,
            "ft" => Self::Ft,
            _ => return None,
        })
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::M => "m",
            Self::Cm => "cm",
            Self::Mm => "mm",
            Self::Um => "um",
            Self::In => "in",
            Self::Ft => "ft",
        }
    }

    pub fn metres(self) -> f64 {
        match self {
            Self::M => 1.0,
            Self::Cm => 0.01,
            Self::Mm => 0.001,
            Self::Um => 1e-6,
            Self::In => 0.0254,
            Self::Ft => 0.3048,
        }
    }

    /// A distance for people: down to a micrometre, without trailing zeros.
    fn number(self, v: f64) -> String {
        let decimals = match self {
            Self::M | Self::Ft => 6,
            Self::In => 5,
            Self::Cm => 4,
            Self::Mm => 3,
            Self::Um => 0,
        };
        let text = format!("{v:.decimals$}");
        let text = match text.contains('.') {
            true => text.trim_end_matches('0').trim_end_matches('.'),
            false => &text,
        };
        if text == "-0" { "0" } else { text }.to_owned()
    }

    fn point(self, v: V3) -> String {
        format!("({})", v.map(|c| self.number(c)).join(", "))
    }
}

/// Which axis of the request points up. glTF files always use Y.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Up {
    /// Blender and Alchemesh: `(x, y, z)` is glTF `(x, z, -y)`.
    Z,
    Y,
}

/// "Move this node by this much in world space."
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Request {
    /// A node name, or enough of its path (`Door/Handle`) to single it out.
    pub node: String,
    #[serde(rename = "move")]
    pub translation: [f64; 3],
    pub unit: Unit,
    pub up: Up,
    /// Largest accepted distance error, in `unit`.
    pub tolerance: f64,
}

/// Distance error accepted when the caller does not choose one: 0.01 mm, in metres.
pub const DEFAULT_TOLERANCE_M: f64 = 1e-5;

impl Request {
    /// From request axes and unit to glTF axes in metres.
    fn to_gltf(&self, v: V3) -> V3 {
        let [x, y, z] = v.map(|c| c * self.unit.metres());
        match self.up {
            Up::Z => [x, z, -y],
            Up::Y => [x, y, z],
        }
    }

    /// From glTF axes in metres to request axes and unit.
    fn to_request(&self, v: V3) -> V3 {
        let [x, y, z] = v.map(|c| c / self.unit.metres());
        match self.up {
            Up::Z => [x, -z, y],
            Up::Y => [x, y, z],
        }
    }

    fn tolerance_m(&self) -> f64 {
        self.tolerance * self.unit.metres()
    }
}

/// Compares the bytes of the files. Reads nothing else and writes nothing.
pub fn verify(
    request: &Request,
    original: &[u8],
    candidate: &[u8],
    control: Option<&[u8]>,
) -> Report {
    let first = Document::parse(original);
    let last = Document::parse(candidate);
    let edit = Edit::Move(request);
    let mut decisive = compare::compare(request, &first, &last, edit);
    let around = control.map(|bytes| {
        let middle = Document::parse(bytes);
        (
            compare::compare(request, &first, &middle, Edit::None),
            compare::compare(request, &middle, &last, edit),
        )
    });
    if let Some((export, change)) = &around {
        decisive.attribute(export, change);
    }
    let (original_to_control, control_to_candidate) = around.unzip();
    Report::new(
        request.clone(),
        Files {
            original: FileId::of(original),
            candidate: FileId::of(candidate),
            control: control.map(FileId::of),
        },
        decisive,
        original_to_control,
        control_to_candidate,
    )
}
