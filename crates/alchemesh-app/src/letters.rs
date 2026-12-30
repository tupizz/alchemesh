//! The letters of `text3d(..., font="round")` and `font="plain"` for the programs: a font file each, beside them.

use std::path::Path;

use crate::made::beside;

/// The font with this name.
pub(crate) fn read(name: &str) -> Result<Vec<u8>, String> {
    let file = format!("{name}.ttf");
    let places = std::env::var("ALCHEMESH_LETTERS").map_or_else(|_| beside("letters", &file), |folder| vec![Path::new(&folder).join(&file)]);
    let Some(path) = places.iter().find(|path| path.is_file()) else {
        let places: Vec<_> = places.iter().map(|path| path.display().to_string()).collect();
        return Err(format!(
            "the letters of font=\"{name}\" are in the file {file}, which is not in {}. It comes with every release, and ALCHEMESH_LETTERS can say in which folder it is",
            places.join(" or ")
        ));
    };
    std::fs::read(path).map_err(|error| format!("cannot read '{}': {error}", path.display()))
}
