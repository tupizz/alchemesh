//! The bytes of an attached file are in memory once, however many scenes can read it.
//!
//! A script with an error is where it counts: the engine tries corrections of the script on copies
//! of the scene, and a copy that has its own bytes makes the memory grow with every attached file.
//!
//! The files are small. Each test pads its files to a size that nothing else asks for, and the
//! allocator counts the blocks of that size.

use alchemesh_core::Scene;
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};
use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};

/// The blocks of one size: how many there are, and the most that there were at the same time.
struct Blocks {
    size: usize,
    now: AtomicUsize,
    most: AtomicUsize,
}

impl Blocks {
    const fn of(size: usize) -> Self {
        Self { size, now: AtomicUsize::new(0), most: AtomicUsize::new(0) }
    }

    fn now(&self) -> usize {
        self.now.load(SeqCst)
    }

    /// The most blocks that there were at the same time while `work` ran.
    fn most_during<T>(&self, work: impl FnOnce() -> T) -> (usize, T) {
        self.most.store(self.now(), SeqCst);
        let result = work();
        (self.most.load(SeqCst), result)
    }
}

// The tests run at the same time, so each one has its own size.
static IN_A_SESSION: Blocks = Blocks::of(65_537);
static IN_COPIES: Blocks = Blocks::of(65_539);
static WATCHED: [&Blocks; 2] = [&IN_A_SESSION, &IN_COPIES];

struct Counting;

// SAFETY: `System` does all the work, with the layout that it was given. The counters never allocate.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        for blocks in WATCHED.iter().filter(|blocks| blocks.size == layout.size()) {
            let now = blocks.now.fetch_add(1, SeqCst) + 1;
            blocks.most.fetch_max(now, SeqCst);
        }
        // SAFETY: the caller keeps the rules of `alloc`, and they are the same here.
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, block: *mut u8, layout: Layout) {
        for blocks in WATCHED.iter().filter(|blocks| blocks.size == layout.size()) {
            blocks.now.fetch_sub(1, SeqCst);
        }
        // SAFETY: `alloc` got the block from `System` with this layout.
        unsafe { System.dealloc(block, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: Counting = Counting;

/// An OBJ file of exactly `size` bytes. Its solid has three edges of `volume`, 6 and 1 that meet at
/// right angles, so it holds a sixth of their product.
fn obj(volume: f64, size: usize) -> Vec<u8> {
    let corners = format!("v 0 0 0\nv {volume} 0 0\nv 0 6 0\nv 0 0 1\nf 1 3 2\nf 1 2 4\nf 1 4 3\nf 2 3 4\n");
    let mut file = Vec::with_capacity(size);
    file.extend_from_slice(corners.as_bytes());
    // The rest is one comment.
    file.resize(size, b'#');
    file
}

/// The volume of the solid that a session reads from `part.obj`.
fn volume_in(session: &mut Session) -> f64 {
    let seen = session.run("part = load(\"part.obj\")").unwrap_or_else(|error| panic!("{error}"));
    seen.parts["part"].volume
}

fn assert_volume(found: f64, right: f64) {
    assert!((found - right).abs() < 1e-6, "the volume is {found} and not {right}");
}

#[test]
fn a_script_with_an_error_neither_copies_nor_loses_an_attached_file() {
    let blocks = &IN_A_SESSION;
    let mut start = Scene::new();
    start.allow_fs_import = false;
    let mut session = Session::new(start, DEFAULT_MEMORY);
    session.insert_asset("part.obj", obj(2.0, blocks.size));
    assert_eq!(blocks.now(), 1, "the session takes the bytes that it is given");

    let (most, result) = blocks.most_during(|| session.run("part = load(\"part.obj\")\nlid = cube(4, 2, 0.4)"));
    let error = result.expect_err("there is no cube").to_string();
    // Only a correction that ran is shown, so this error went through the copies.
    assert!(error.contains("; fix: lid = box("), "{error}");
    assert_eq!(most, 1, "every scene that tried a correction reads the same bytes");

    assert_volume(volume_in(&mut session), 2.0);
    assert_eq!(blocks.now(), 1);

    session.insert_asset("part.obj", obj(5.0, blocks.size));
    assert_eq!(blocks.now(), 1, "the file that was replaced is gone");
    assert_volume(volume_in(&mut session), 5.0);

    session.restart(|_| ());
    assert_eq!(blocks.now(), 0, "a reset lets go of the files");
    let error = session.run("part = load(\"part.obj\")").expect_err("the file is gone").to_string();
    assert!(error.contains("upload 'part.obj'"), "{error}");
}

#[test]
fn copies_of_a_scene_share_a_file_until_one_of_them_replaces_it() {
    let blocks = &IN_COPIES;
    let volume = |scene: &Scene| scene.load_asset_mesh_with_opts("part.obj", None).unwrap().signed_volume();
    let mut original = Scene::new();
    original.insert_asset("part.obj", obj(2.0, blocks.size));

    let mut copy = original.clone();
    let mapped = original.map_world_vertices(|point| point);
    assert_eq!(blocks.now(), 1, "the three scenes read the same bytes");

    copy.insert_asset("part.obj", obj(5.0, blocks.size));
    assert_volume(volume(&copy), 5.0);
    assert_volume(volume(&original), 2.0);
    assert_volume(volume(&mapped), 2.0);
    assert_eq!(blocks.now(), 2);

    drop((original, mapped));
    assert_eq!(blocks.now(), 1, "the first file goes with the last scene that reads it");
    assert_volume(volume(&copy), 5.0);
}
