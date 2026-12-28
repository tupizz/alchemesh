//! The key that names an operation by everything its result depends on.
//!
//! The cache of results is in `alchemesh-core`. The key is here because it reads every field of a
//! mesh, private ones included.

use crate::mesh::{GeomHasher, PolyMesh};
use crate::sorting::SharedSort as _;
use std::fmt::Write as _;

/// Inputs that mix more operations than this are not worth a key.
const MAX_IDS: usize = 512;

/// Builds the key of one operation from everything its result depends on.
pub struct OpKeyBuilder {
    hash: GeomHasher,
    ids: Vec<u32>,
    ok: bool,
}

/// Key of an operation, with the operation ids found in its inputs in order of appearance.
pub struct OpKey {
    pub hash: u128,
    pub ids: Vec<u32>,
    pub base: u32,
}

impl Default for OpKeyBuilder {
    fn default() -> Self {
        Self {
            hash: GeomHasher::new(),
            ids: Vec::new(),
            ok: true,
        }
    }
}

impl std::fmt::Write for OpKeyBuilder {
    fn write_str(&mut self, s: &str) -> std::fmt::Result {
        self.text(s);
        Ok(())
    }
}

impl OpKeyBuilder {
    #[inline]
    pub fn word(&mut self, x: u64) {
        self.hash.word(x);
    }

    pub fn text(&mut self, s: &str) {
        self.bytes(s.as_bytes());
    }

    pub fn bytes(&mut self, bytes: &[u8]) {
        self.word(bytes.len() as u64);
        for chunk in bytes.chunks(8) {
            let mut b = [0u8; 8];
            b[..chunk.len()].copy_from_slice(chunk);
            self.word(u64::from_le_bytes(b));
        }
    }

    pub fn debug(&mut self, value: &impl std::fmt::Debug) {
        let _ = write!(self, "{value:?}");
    }

    /// The result depends on something that has no key.
    pub fn refuse(&mut self) {
        self.ok = false;
    }

    pub fn op_id(&mut self, id: u32) -> u64 {
        // Neighbouring faces mostly come from the same operation: look from the latest id back.
        if let Some(i) = self.ids.iter().rposition(|&x| x == id) {
            return i as u64;
        }
        if self.ids.len() == MAX_IDS {
            self.ok = false;
            return 0;
        }
        self.ids.push(id);
        (self.ids.len() - 1) as u64
    }

    pub fn mesh(&mut self, mesh: &PolyMesh) {
        self.ok &= mesh.hash_content(self);
    }

    /// The hash of what the key has so far, whatever the ids of the operations are.
    pub fn content(self) -> u128 {
        self.hash.finish()
    }

    /// `base` is the scene's operation counter. `None` when the inputs hold something the key
    /// does not cover.
    pub fn finish(mut self, base: u32) -> Option<OpKey> {
        // The ids' relative order, and which one is the "no operation" id 0.
        let mut order: Vec<usize> = (0..self.ids.len()).collect();
        order.sort_shared_by_key(|&i| self.ids[i]);
        for i in order {
            let id = self.ids[i];
            self.hash.word(((i as u64) << 1) | u64::from(id == 0));
            self.hash.word(u64::from(id.saturating_sub(base)));
        }
        self.ok.then(|| OpKey {
            hash: self.hash.finish(),
            ids: self.ids,
            base,
        })
    }
}
