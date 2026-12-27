//! The rig of a scene for a page that moves it on every frame.
//!
//! It is a module of its own because a page asks for it at the first drag, and because a drag must not
//! wait for the engine, which runs scripts in a worker. The calculation is the one of `alchemesh-rig`,
//! so the engine shows the same pose when the script has the new target.
//!
//! `lib/rig.mjs` is the only caller. It writes the targets and reads the matrices in the memory of the
//! module, so a frame copies and parses nothing. Everything else crosses as a list of numbers, see
//! [`numbers`]: reading and writing JSON would take almost half of the module.

mod numbers;

use alchemesh_rig::Live;
use numbers::Told;
use std::cell::RefCell;

struct Open {
    id: u32,
    live: Live,
    /// Three numbers for each target of the rig. Without a first number, the target is the one of the script.
    targets: Vec<f64>,
}

#[derive(Default)]
struct State {
    last: u32,
    /// A page has a few open at a time
    rigs: Vec<Open>,
    /// What JavaScript sends
    question: Vec<f64>,
    /// Why the last call did not do what it was asked
    answer: Told,
}

impl State {
    fn rig(&mut self, id: u32) -> Option<&mut Open> {
        self.rigs.iter_mut().find(|open| open.id == id)
    }
}

thread_local! {
    static STATE: RefCell<State> = RefCell::default();
}

fn with<T>(run: impl FnOnce(&mut State) -> T) -> T {
    STATE.with(|state| run(&mut state.borrow_mut()))
}

/// Where to write `len` numbers for [`rig_open`].
#[no_mangle]
pub extern "C" fn rig_question(len: usize) -> *mut f64 {
    with(|state| {
        state.question = vec![0.0; len];
        state.question.as_mut_ptr()
    })
}

/// Opens the rig of the question, as [`numbers::rig`] reads it. 0 is a rig that cannot be, and the
/// answer is the text that says why.
#[no_mangle]
pub extern "C" fn rig_open() -> u32 {
    with(|state| {
        let question = std::mem::take(&mut state.question);
        match numbers::rig(&question).ok_or_else(|| "the rig is cut short".to_string()).and_then(Live::new) {
            Ok(live) => {
                state.last += 1;
                let targets = vec![f64::NAN; 3 * live.rig().targets().count()];
                state.rigs.push(Open { id: state.last, live, targets });
                state.last
            }
            Err(error) => {
                state.answer = Told::default().text(&error);
                0
            }
        }
    })
}

/// Where the targets of a rig are, three numbers for each one, first the aims and then the limbs. The place stays until it closes.
#[no_mangle]
pub extern "C" fn rig_targets(id: u32) -> *mut f64 {
    with(|state| state.rig(id).map_or(std::ptr::null_mut(), |open| open.targets.as_mut_ptr()))
}

/// Where the matrices of a rig are, 16 numbers for each node. The place stays until it closes.
#[no_mangle]
pub extern "C" fn rig_matrices(id: u32) -> *const f32 {
    with(|state| state.rig(id).map_or(std::ptr::null(), |open| open.live.matrices().as_ptr().cast()))
}

/// Moves a rig to its targets. 0 is a pose that cannot be: the matrices stay, and the answer has the
/// diagnostics, one after the other.
#[no_mangle]
pub extern "C" fn rig_pose(id: u32) -> u32 {
    with(|state| {
        let Some(open) = state.rigs.iter_mut().find(|open| open.id == id) else { return 0 };
        let targets: Vec<_> = open.targets.chunks_exact(3).map(|at| (!at[0].is_nan()).then_some([at[0], at[1], at[2]])).collect();
        match open.live.pose(&targets) {
            Ok(()) => 1,
            Err(diagnostics) => {
                state.answer = diagnostics.iter().fold(Told::default(), Told::diagnostic);
                0
            }
        }
    })
}

#[no_mangle]
pub extern "C" fn rig_answer() -> *const f64 {
    with(|state| state.answer.0.as_ptr())
}

#[no_mangle]
pub extern "C" fn rig_answer_len() -> usize {
    with(|state| state.answer.0.len())
}

#[no_mangle]
pub extern "C" fn rig_close(id: u32) {
    with(|state| state.rigs.retain(|open| open.id != id));
}
