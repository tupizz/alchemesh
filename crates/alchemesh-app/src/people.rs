//! The people of `person(...)` for the programs. The body is a file beside them, so that a program is as
//! small as before for whoever has nobody in a scene. It is read with the first person.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use alchemesh_person::Body;

/// Scripts of this program can have people from now on.
pub fn invite() {
    alchemesh_core::made::make_with(|name| {
        static BODY: OnceLock<Result<Body, String>> = OnceLock::new();
        let asked = name.strip_prefix("person:").ok_or_else(|| format!("nobody here makes '{name}'"))?;
        BODY.get_or_init(read).as_ref().map(|body| body.answer(asked)).map_err(Clone::clone)
    });
}

fn read() -> Result<Body, String> {
    let places = places();
    let Some(path) = places.iter().find(|path| path.is_file()) else {
        let places: Vec<_> = places.iter().map(|path| path.display().to_string()).collect();
        return Err(format!(
            "the body is in the file person.bin, which is not in {}. It comes with every release, and ALCHEMESH_PERSON can say where it is",
            places.join(" or ")
        ));
    };
    let file = std::fs::read(path).map_err(|error| format!("cannot read '{}': {error}", path.display()))?;
    Body::read(&file).map_err(|error| format!("'{}': {error}", path.display()))
}

/// Where the file can be: where the environment says and nowhere else, or beside the program, in the share
/// folder of a package, or in the repository that built it.
fn places() -> Vec<PathBuf> {
    if let Ok(path) = alchemesh_core::env::var("PERSON") {
        return vec![path.into()];
    }
    let program = std::env::current_exe().and_then(std::fs::canonicalize).unwrap_or_default();
    let folder = program.parent().unwrap_or(Path::new(""));
    let installed = [folder.join("person"), folder.join("../share/alchemesh/person")];
    let built = program.ancestors().find(|folder| folder.ends_with("target")).and_then(|target| target.parent());
    let folders = installed.into_iter().chain(built.map(|repository| repository.join("assets/person")));
    folders.map(|folder| folder.join("person.bin")).collect()
}
