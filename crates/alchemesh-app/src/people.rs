//! The people of `person(...)` for the programs. The body is a file beside them, so that a program is as
//! small as before for whoever has nobody in a scene. It is read with the first person.

use std::path::PathBuf;
use std::sync::OnceLock;

use alchemesh_person::Body;

use crate::made::beside;

/// The person of this description, without the `person:` of the file.
pub(crate) fn make(asked: &str) -> Result<Vec<u8>, String> {
    static BODY: OnceLock<Result<Body, String>> = OnceLock::new();
    BODY.get_or_init(read).as_ref().map(|body| body.answer(asked)).map_err(Clone::clone)
}

fn read() -> Result<Body, String> {
    let places = std::env::var("ALCHEMESH_PERSON").map_or_else(|_| beside("person", "person.bin"), |path| vec![PathBuf::from(path)]);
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
