//! What an SVG draws more than once: `use` puts a copy of a shape in another place.

use super::cad2d::{svg_length, SVG_NOT_DRAWN};
use super::svg_cut::reference;
use super::svg_paint::Defs;
use super::{XmlEvent, XmlTag};
use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

/// A copy can have copies in it. Real drawings go two or three deep.
const DEEPEST: usize = 32;
/// How many bytes of copies a drawing can have.
const MOST_BYTES: usize = 8 * 1024 * 1024;
/// The bytes of an event without its attributes.
const EVENT_BYTES: usize = 64;

const SHAPES: [&str; 7] = ["rect", "circle", "ellipse", "polygon", "polyline", "path", "line"];
/// What else says something about shapes, and nothing without them.
const AROUND_SHAPES: [&str; 9] = ["g", "a", "svg", "switch", "text", "tspan", "image", "use", "foreignObject"];

/// The elements of a drawing by their names and their places.
pub(super) struct Index<'a> {
    pub events: &'a [XmlEvent],
    /// Where the element with each id starts.
    pub ids: HashMap<&'a str, usize>,
    /// Where the element that starts here ends. One without content ends where it starts.
    ends: Vec<usize>,
    /// Where the element starts that this one is in.
    parents: Vec<Option<usize>>,
    /// The bytes of all events before each one.
    before: Vec<usize>,
}

impl<'a> Index<'a> {
    pub fn of(events: &'a [XmlEvent]) -> Self {
        let mut ids = HashMap::new();
        let mut ends: Vec<usize> = (0..events.len()).collect();
        let mut parents = Vec::with_capacity(events.len());
        let mut before = vec![0];
        let mut open = Vec::new();
        for (i, event) in events.iter().enumerate() {
            parents.push(open.last().copied());
            let mut bytes = EVENT_BYTES;
            if let XmlEvent::Tag(tag) = event {
                bytes += tag.attrs.iter().map(|(name, value)| name.len() + value.len()).sum::<usize>();
                if tag.is_end {
                    if let Some(start) = open.pop() {
                        ends[start] = i;
                    }
                } else {
                    if let Some(id) = tag.attr("id") {
                        ids.entry(id).or_insert(i);
                    }
                    if !tag.is_self_closing {
                        open.push(i);
                    }
                }
            }
            before.push(before[i] + bytes);
        }
        Self { events, ids, ends, parents, before }
    }

    /// The element that starts here.
    pub fn tag(&self, start: usize) -> Option<&'a XmlTag> {
        match &self.events[start] {
            XmlEvent::Tag(tag) => Some(tag),
            XmlEvent::Text(_) => None,
        }
    }

    /// The elements around this one, from the outermost to itself.
    pub fn path_to(&self, start: usize) -> Vec<&'a XmlTag> {
        let (mut path, mut at) = (Vec::new(), Some(start));
        while let Some(start) = at {
            path.extend(self.tag(start));
            at = self.parents[start];
        }
        path.reverse();
        path
    }

    /// What is in the element that starts here, with a group in the place of each `use`, and how many bytes it has.
    /// A clip takes only the shapes that are directly in it, or that a `use` there repeats.
    pub fn inside(&self, start: usize, is_clip: bool) -> (Vec<Cow<'a, XmlEvent>>, usize) {
        let mut copier = Copier::new(self, HashSet::new());
        let end = self.ends[start];
        if !is_clip {
            copier.copy(start + 1, end, &mut Vec::new());
        }
        let is_shape = |at: usize| self.tag(at).is_some_and(|tag| SHAPES.contains(&tag.local_name()) || tag.local_name() == "text");
        let mut at = start + 1;
        while is_clip && at < end {
            let last = self.ends[at];
            match self.tag(at) {
                Some(tag) if tag.local_name() == "use" && target_of(tag, &self.ids).is_some_and(is_shape) => {
                    copier.repeat(at, tag, &mut Vec::new());
                }
                Some(_) if is_shape(at) => copier.copy(at, last + 1, &mut Vec::new()),
                _ => {}
            }
            at = last + 1;
        }
        let bytes = self.before[end] - self.before[start] + MOST_BYTES - copier.bytes_left;
        (copier.out, bytes)
    }

    /// The shapes that only a clip or a mask repeats, and only to cut images. No image is read, and such a shape is
    /// the nearest thing to it.
    fn stand_ins(&self, defs: &Defs) -> HashSet<usize> {
        // How many shapes are drawn before each event, and which shape each clip repeats.
        let (mut drawn, mut repeats, mut stand_ins) = (vec![0], Vec::new(), HashSet::new());
        let (mut hidden_to, mut waits_to, mut clip, mut has_image) = (0, 0, 0, false);
        let is_image = |at: usize| self.tag(at).is_some_and(|tag| tag.local_name() == "image");
        for at in 0..self.events.len() {
            let mut count = 0;
            if let Some(tag) = self.tag(at).filter(|tag| !tag.is_end) {
                let name = tag.local_name();
                if SVG_NOT_DRAWN.contains(&name) && at >= hidden_to {
                    (hidden_to, clip) = (self.ends[at], at);
                }
                if matches!(name, "defs" | "symbol") {
                    waits_to = waits_to.max(self.ends[at]);
                }
                has_image |= name == "image";
                let target = target_of(tag, &self.ids).filter(|_| name == "use");
                if let Some(start) = target {
                    // What the drawing repeats itself has no clip.
                    repeats.push((if at < hidden_to { clip } else { usize::MAX }, start));
                }
                count = usize::from(at >= hidden_to.max(waits_to) && (SHAPES.contains(&name) || target.is_some_and(|start| !is_image(start))));
            }
            drawn.push(drawn[at] + count);
        }
        if !has_image {
            return stand_ins;
        }
        // The clips that cut a shape, and the drawing itself.
        let mut others = HashSet::from([usize::MAX]);
        for at in 0..self.events.len() {
            if let Some(tag) = self.tag(at).filter(|tag| !tag.is_end && drawn[self.ends[at] + 1] > drawn[at]) {
                let style = defs.style(tag);
                for name in ["clip-path", "mask"] {
                    others.extend(reference(tag, &style, name).and_then(|id| self.ids.get(id)));
                }
            }
        }
        stand_ins.extend(repeats.iter().map(|(_, start)| *start));
        for (clip, start) in repeats {
            if others.contains(&clip) {
                stand_ins.remove(&start);
            }
        }
        stand_ins
    }
}

/// A drawing with a group in the place of each `use`, and without the shapes that only wait to be repeated.
pub(super) struct Copies<'a> {
    pub events: Vec<Cow<'a, XmlEvent>>,
    pub has_any: bool,
    /// Whether the file has nothing but shapes that wait, as a set of icons does. Then it is as it was.
    pub all_wait: bool,
}

impl<'a> Copies<'a> {
    /// A `use` that has nothing to repeat, repeats itself, or asks for more copies than there is room for, stays.
    pub fn of(index: &Index<'a>, defs: &Defs) -> Self {
        let events = index.events;
        let mut copier = Copier::new(index, index.stand_ins(defs));
        copier.copy(0, events.len(), &mut Vec::new());
        if copier.waits && !copier.draws {
            return Self { all_wait: true, ..Self::none(events) };
        }
        Self { has_any: copier.bytes_left < MOST_BYTES, events: copier.out, all_wait: false }
    }

    /// The drawing as the file has it.
    pub fn none(events: &'a [XmlEvent]) -> Self {
        Self { events: events.iter().map(Cow::Borrowed).collect(), has_any: false, all_wait: false }
    }
}

struct Copier<'i, 'a> {
    index: &'i Index<'a>,
    /// Where the shapes start that are drawn where they wait, in the place of an image.
    stands_in: HashSet<usize>,
    bytes_left: usize,
    out: Vec<Cow<'a, XmlEvent>>,
    /// Whether a shape is drawn, and whether one only waits.
    draws: bool,
    waits: bool,
}

impl<'i, 'a> Copier<'i, 'a> {
    fn new(index: &'i Index<'a>, stands_in: HashSet<usize>) -> Self {
        Self { index, stands_in, bytes_left: MOST_BYTES, out: Vec::new(), draws: false, waits: false }
    }

    /// Copy the events of `from..to`. `within` has the shapes that are being repeated, from the outside in.
    fn copy(&mut self, from: usize, to: usize, within: &mut Vec<usize>) {
        let events = self.index.events;
        // Up to here, shapes only wait to be repeated.
        let mut waits_to = from;
        let mut i = from;
        while i < to {
            let at = i;
            i += 1;
            let XmlEvent::Tag(tag) = &events[at] else {
                self.out.push(Cow::Borrowed(&events[at]));
                continue;
            };
            let name = tag.local_name();
            if !tag.is_end && SVG_NOT_DRAWN.contains(&name) {
                i = self.index.ends[at] + 1;
                self.out.extend(events[at..i].iter().map(Cow::Borrowed));
                continue;
            }
            if matches!(name, "defs" | "symbol") {
                if !tag.is_end {
                    waits_to = waits_to.max(self.index.ends[at]);
                }
                continue;
            }
            let is_shape = SHAPES.contains(&name);
            if at < waits_to && self.stands_in.contains(&at) && !tag.is_end {
                i = self.index.ends[at] + 1;
                self.copy(at, i, within);
                continue;
            }
            if at < waits_to {
                self.waits |= is_shape;
                if !is_shape && !AROUND_SHAPES.contains(&name) {
                    self.out.push(Cow::Borrowed(&events[at]));
                }
                continue;
            }
            self.draws |= is_shape;
            if name == "use" && !tag.is_end {
                i = self.index.ends[at] + 1;
                if !self.repeat(at, tag, within) {
                    self.out.push(Cow::Owned(XmlEvent::Tag(XmlTag { is_self_closing: true, ..tag.clone() })));
                }
                continue;
            }
            self.out.push(Cow::Borrowed(&events[at]));
        }
    }

    /// Put a copy in the place of the `use` at `at`, unless it cannot have one.
    fn repeat(&mut self, at: usize, tag: &XmlTag, within: &mut Vec<usize>) -> bool {
        let events = self.index.events;
        let Some(start) = target_of(tag, &self.index.ids) else { return false };
        let end = self.index.ends[start];
        let bytes = self.index.before[end + 1] - self.index.before[start] + EVENT_BYTES;
        if within.contains(&start) || (start..=end).contains(&at) || within.len() >= DEEPEST || bytes > self.bytes_left {
            return false;
        }
        let length = |name: &str| tag.attr(name).map_or(Some(0.0), |text| svg_length(text, None));
        let (Some(x), Some(y)) = (length("x"), length("y")) else { return false };
        let XmlEvent::Tag(target) = &events[start] else { return false };
        self.bytes_left -= bytes;

        let mut group = tag.clone();
        group.name = "g".into();
        group.is_self_closing = false;
        group.attrs.retain(|(name, _)| !matches!(name.rsplit(':').next(), Some("x" | "y" | "width" | "height" | "href" | "transform")));
        group.attrs.push(("transform".into(), format!("{} translate({x} {y})", tag.attr("transform").unwrap_or_default())));
        let end_of = |name: &str| Cow::Owned(XmlEvent::Tag(XmlTag { name: name.into(), attrs: Vec::new(), is_end: true, is_self_closing: false }));
        self.out.push(Cow::Owned(XmlEvent::Tag(group)));
        within.push(start);
        if matches!(target.local_name(), "symbol" | "svg") {
            // Both have a room of their own, and the `use` says how large it is.
            let mut room = target.clone();
            room.name = "svg".into();
            for side in ["width", "height"] {
                if let Some(length) = tag.attr(side) {
                    room.attrs.retain(|(name, _)| name != side);
                    room.attrs.push((side.into(), length.into()));
                }
            }
            if !room.is_self_closing {
                self.out.push(Cow::Owned(XmlEvent::Tag(room)));
                self.copy(start + 1, end, within);
                self.out.push(end_of("svg"));
            }
        } else {
            self.copy(start, end + 1, within);
        }
        within.pop();
        self.out.push(end_of("g"));
        true
    }
}

/// Where the element starts that a `use` repeats.
fn target_of(tag: &XmlTag, ids: &HashMap<&str, usize>) -> Option<usize> {
    ids.get(tag.attr("href")?.trim().strip_prefix('#')?).copied()
}
