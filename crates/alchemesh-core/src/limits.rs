//! How large a part and a file can be. Every reader, the scene and the texts take the numbers from here.

use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};

/// A face is a triangle or a polygon.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// In a part, in what `inst()` copies and in a file
    pub faces: usize,
    pub file_bytes: usize,
}

/// For a person on their own computer. A cube that is divided 9 times has 1,572,864 faces, and 3,145,728 as an STL.
/// An STL of 4,000,000 triangles has 200,000,084 bytes.
pub const USUAL: Limits = Limits { faces: 4_000_000, file_bytes: 200 << 20 };
/// For a program that works for strangers, where somebody else pays for the memory and the time.
pub const SERVER: Limits = Limits { faces: 200_000, file_bytes: 32 << 20 };

/// All parts of a scene together. It leaves room in the 4 GB of the web module to write a file.
pub const SCENE_FACES: usize = 8_000_000;
const SESSION_FACES: usize = 13_000_000;

impl Limits {
    /// The scene with its checkpoints and the steps that `undo` can take back: 64 steps of a part of 200,000.
    pub(crate) fn session_faces(&self) -> usize {
        self.scene_faces().saturating_add(SESSION_FACES - SCENE_FACES)
    }

    /// Two of the largest parts always fit.
    pub fn scene_faces(&self) -> usize {
        SCENE_FACES.max(self.faces.saturating_mul(2))
    }
}

static FACES: AtomicUsize = AtomicUsize::new(USUAL.faces);
static FILE_BYTES: AtomicUsize = AtomicUsize::new(USUAL.file_bytes);

/// The limits of this program now.
pub fn limits() -> Limits {
    Limits { faces: FACES.load(Relaxed), file_bytes: FILE_BYTES.load(Relaxed) }
}

/// For the scenes and the files that come after this.
pub fn set_limits(Limits { faces, file_bytes }: Limits) {
    FACES.store(faces, Relaxed);
    FILE_BYTES.store(file_bytes, Relaxed);
}

/// A file cannot have more corners than its faces could use when they share none.
pub(crate) fn most_verts() -> usize {
    limits().faces.saturating_mul(3)
}

/// What everything that comes out of one compressed file can take together. The text of a 3MF is larger than its triangles.
pub(crate) fn most_unpacked() -> usize {
    limits().file_bytes.saturating_mul(2)
}

/// Someone at a page cannot raise the limit.
pub(crate) const ADVICE: &str = if cfg!(target_arch = "wasm32") {
    "Load a version with fewer faces"
} else {
    "Load a version with fewer faces, or raise the limit with ALCHEMESH_MAX_FACES"
};

pub(crate) fn too_many_faces(format: &str) -> String {
    format!("{format} exceeds max face budget ({}). {ADVICE}", limits().faces)
}

pub(crate) fn too_many_verts(format: &str) -> String {
    format!("{format} exceeds max vertex budget ({}). {ADVICE}", most_verts())
}

/// How many of the things that a file says it has can really be in it, at three bytes for each. The rest is not worth
/// any memory: the file ends before them.
pub(crate) fn room_for(count: usize, file: &[u8]) -> usize {
    count.min(file.len() / 3 + 1)
}

pub(crate) fn check_file_size(format: &str, bytes: &[u8]) -> Result<(), String> {
    let most = limits().file_bytes;
    if bytes.len() > most {
        return Err(format!("{format} exceeds max size ({most} bytes). Load a version with fewer faces, or as a binary file such as GLB"));
    }
    Ok(())
}
