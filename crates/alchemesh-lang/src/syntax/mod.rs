//! Reads an `Alchemesh-Pipe` script into a tree, without calculating anything.
//!
//! The reader answers one question: is this well written? It knows no scene, no operation and no
//! value, so an unknown name or a wrong argument is still found while the script is evaluated.

mod reader;
pub mod tree;

pub(crate) use reader::{nesting_error, MAX_PARSE_DEPTH};

use crate::lexer::tokenize;
use reader::read_symbols;

/// Read a whole script. The error is the first mistake of writing, as `line N: ...`.
///
/// ```
/// use alchemesh_lang::syntax::read;
///
/// assert_eq!(read("p = box(1, 2, 3) | move(0, 0, 1)").expect("well written").statements.len(), 1);
/// assert!(read("a = 1\nb = a if a < 0 else 2 3").expect_err("a value too many").starts_with("line 2: "));
/// ```
pub fn read(src: &str) -> Result<tree::Script, String> {
    read_in(src, false)
}

/// Read a script for a scene. `not_is_a_name` says that a part or a variable of the scene is called `not`.
pub(crate) fn read_in(src: &str, not_is_a_name: bool) -> Result<tree::Script, String> {
    read_symbols(src, &tokenize(src)?, not_is_a_name)
}
