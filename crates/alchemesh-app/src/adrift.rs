//! What a model reads about the parts that nothing holds: each problem once, and again when something touches it.

use alchemesh_core::scene::Adrift;
use alchemesh_core::Scene;

/// The rest of a longer list is a number.
const MOST_NAMES: usize = 12;

/// The parts that nothing holds, as the reader knows them.
#[derive(Default)]
pub struct Told(Vec<Adrift>);

impl Told {
    /// A line about what nothing holds and the reader does not know yet. They also know the scene `before`, if there
    /// is one. A thing that gets more parts in the air stays known, and one that moves as a whole does not.
    pub fn news(&mut self, scene: &Scene, before: Option<&Scene>) -> Option<String> {
        let now = scene.adrift();
        let before = before.map(Scene::adrift).unwrap_or_default();
        let mut names = String::new();
        let (mut count, mut group, mut is_known) = (0, 0, false);
        for one in &now {
            let is_first = one.group != group;
            if is_first {
                group = one.group;
                is_known = knows(&self.0, &now, group) || knows(&before, &now, group);
            }
            if is_known {
                continue;
            }
            count += 1;
            if count > MOST_NAMES {
                continue;
            }
            if count > 1 {
                names += if is_first { ", " } else { " + " };
            }
            names += &one.name;
            if one.copies > 1 {
                names += &format!(" ({} copies)", one.copies);
            }
        }
        self.0 = now;
        if count > MOST_NAMES {
            names += &format!(" and {} more", count - MOST_NAMES);
        }
        (count > 0).then(|| format!("in the air: nothing holds {names}. Put each on what carries it, or leave it if it is meant to float or hang, as a bird or a lamp."))
    }
}

/// Whether who knows the parts of `old` knows this group of now. The rest of a thing is news when one of its parts
/// left the air: that was half a repair.
fn knows(old: &[Adrift], now: &[Adrift], group: usize) -> bool {
    old.iter().any(|one| {
        now.iter().any(|other| other.group == group && other.name == one.name && other.bounds == one.bounds)
            && old.iter().all(|part| part.group != one.group || now.iter().any(|other| other.name == part.name))
    })
}
