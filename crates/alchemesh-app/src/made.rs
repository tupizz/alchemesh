//! What a script asks for and the engine does not have: people and letters. Their files are beside the programs.

use std::path::{Path, PathBuf};

use alchemesh_core::made::{FONTS, LETTERS};

/// Scripts of this program can have people and the letters that come with Alchemesh from now on.
pub fn invite() {
    alchemesh_core::made::make_with(|name| {
        if let Some(asked) = name.strip_prefix("person:") {
            return crate::people::make(asked);
        }
        match name.strip_prefix(LETTERS) {
            Some(font) if FONTS.contains(&font) => crate::letters::read(font),
            _ => Err(format!("nobody here makes '{name}'")),
        }
    });
}

/// Where a file that comes with the program can be: in a folder beside it, in the share folder of a package, or in
/// the repository that built it.
pub(crate) fn beside(folder: &str, file: &str) -> Vec<PathBuf> {
    let program = std::env::current_exe().and_then(std::fs::canonicalize).unwrap_or_default();
    let home = program.parent().unwrap_or(Path::new(""));
    let installed = [home.join(folder), home.join("../share/alchemesh").join(folder)];
    let built = program.ancestors().find(|folder| folder.ends_with("target")).and_then(|target| target.parent());
    let folders = installed.into_iter().chain(built.map(|repository| repository.join("assets").join(folder)));
    folders.map(|folder| folder.join(file)).collect()
}
