//! The material that `add`, `cut` and `intersect` give to a second part that has none.

use alchemesh_core::boolean::BoolOp;
use alchemesh_core::mesh::{Material, PolyMesh};

/// Gives a material to each part of `others` that has none, before `op` joins them to `base`.
///
/// A cut and an intersection show the inside of `base`, so the new faces get the first material of
/// `base`. An added part gets the material of `base` when there is only one. When there are more,
/// nothing says which one to take, and the part gets the default. Only materials that some face of
/// `base` has count: a part that was painted again still lists the old one.
pub(crate) fn give_material(others: &mut [PolyMesh], base: &PolyMesh, op: BoolOp) {
    // A slot that is not in the list counts as the first one, as in the Booleans.
    let slot = |id: u16| if usize::from(id) < base.materials.len() { id } else { 0 };
    let used = || base.faces.iter().map(|face| slot(face.mat_id));
    let Some(first) = used().min().and_then(|id| base.materials.get(usize::from(id))) else {
        return;
    };
    let material = match op {
        BoolOp::Difference | BoolOp::Intersect => first.clone(),
        BoolOp::Union if used().min() == used().max() => first.clone(),
        BoolOp::Union => Material::default(),
    };
    for other in others.iter_mut().filter(|other| other.materials.is_empty()) {
        other.materials.push(material.clone());
        for face in &mut other.faces {
            face.mat_id = 0;
        }
    }
}
