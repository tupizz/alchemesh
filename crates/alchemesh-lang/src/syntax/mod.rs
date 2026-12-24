//! Reads an `Alchemesh-Pipe` script into a tree, without calculating anything.
//!
//! The reader answers one question: is this well written? It knows no scene, no operation and no
//! value, so an unknown name or a wrong argument is still found while the script is evaluated.

#[cfg(test)]
mod agreement;
mod reader;
pub mod tree;

pub(crate) use reader::{nesting_error, MAX_PARSE_DEPTH};

use crate::lexer::{tokenize, Tok};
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
    read_symbols(&tokenize(src)?)
}

/// The symbols of a script that has no mistake of writing in any line, for whoever calculates it.
pub(crate) fn well_written(src: &str) -> Result<Vec<(Tok, usize)>, String> {
    let symbols = tokenize(src)?;
    read_symbols(&symbols)?;
    Ok(symbols)
}
