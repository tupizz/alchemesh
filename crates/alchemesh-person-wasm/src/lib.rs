//! The body of a person for a page and for the npm package.
//!
//! It is a module of its own because a page asks for it, and for the pack, with its first person.
//! `lib/person.mjs` is the only caller. Everything crosses as bytes in the memory of the module.

use std::cell::RefCell;

use alchemesh_person::Body;

#[cfg(target_arch = "wasm32")]
mod memory;

#[cfg(target_arch = "wasm32")]
#[global_allocator]
static MEMORY: memory::Memory = memory::Memory::new();

#[derive(Default)]
struct State {
    body: Option<Body>,
    /// What JavaScript sends
    question: Vec<u8>,
    answer: Vec<u8>,
}

thread_local! {
    static STATE: RefCell<State> = RefCell::default();
}

fn with<T>(run: impl FnOnce(&mut State) -> T) -> T {
    STATE.with(|state| run(&mut state.borrow_mut()))
}

/// Where to write `len` bytes for the next call.
#[no_mangle]
pub extern "C" fn person_question(len: usize) -> *mut u8 {
    with(|state| {
        state.question = vec![0; len];
        state.question.as_mut_ptr()
    })
}

/// Reads the pack of the question. 0 is a file that is not one, and the answer says why.
#[no_mangle]
pub extern "C" fn person_open() -> u32 {
    with(|state| match Body::read(&std::mem::take(&mut state.question)) {
        Ok(body) => {
            state.body = Some(body);
            1
        }
        Err(why) => {
            state.answer = why.into_bytes();
            0
        }
    })
}

/// Makes the person of the question, as `Body::answer` says. Call [`person_open`] first.
#[no_mangle]
pub extern "C" fn person_make() {
    with(|state| {
        let asked = std::str::from_utf8(&state.question).unwrap_or_default();
        state.answer = state.body.as_ref().map_or_else(Vec::new, |body| body.answer(asked));
    });
}

#[no_mangle]
pub extern "C" fn person_answer() -> *const u8 {
    with(|state| state.answer.as_ptr())
}

#[no_mangle]
pub extern "C" fn person_answer_len() -> usize {
    with(|state| state.answer.len())
}
