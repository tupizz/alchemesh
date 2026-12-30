//! Attached files that a script does not name because the host makes them, such as the body of a person
//! or the letters of `font="round"`.
//!
//! The engine does not have the code or the data for them. A program that does calls [`make_with`] once.
//! A page or an application attaches the file when the engine asks for it, and runs the script again.

use std::sync::{Arc, OnceLock};

use crate::Scene;

/// Makes the file that has this name, or says why it cannot.
pub type Maker = fn(&str) -> Result<Vec<u8>, String>;

static MAKER: OnceLock<Maker> = OnceLock::new();

/// Says who makes these files in this program. Only the first one counts.
pub fn make_with(maker: Maker) {
    MAKER.get_or_init(|| maker);
}

/// Whether a file is one that the host makes. Its name says everything about what is in it.
pub fn is_made(name: &str) -> bool {
    name.starts_with("person:") || name.starts_with(LETTERS)
}

/// What the names of the fonts that come with Alchemesh start with, as files: `letters:round`.
pub const LETTERS: &str = "letters:";

/// What a script calls these fonts, in the place of a file.
pub const FONTS: [&str; 2] = ["round", "plain"];

impl Scene {
    /// The file with this name, which says everything about what is in it: `person:height=1.7;pose=sit`.
    ///
    /// # Errors
    /// Has the words `attach '<name>'` when nobody in this program makes it, for a host that can.
    pub fn made(&self, name: &str) -> Result<Arc<Vec<u8>>, String> {
        if let Some(file) = self.assets.get(name) {
            return Ok(Arc::clone(file));
        }
        match MAKER.get() {
            Some(make) => make(name).map(Arc::new),
            None if name.starts_with(LETTERS) => Err(format!("this program does not have these letters. Load them with loadLetters() of 'alchemesh/letters', and attach '{name}'")),
            None => Err(format!("this program has no code for it. Load it with loadPeople() of 'alchemesh/person', or attach '{name}'")),
        }
    }
}
