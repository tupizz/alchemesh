//! What the clips and the masks of an SVG leave of its shapes.
//!
//! Each one becomes an area on the page once, and a shape in several of them is cut by what they have in common.
//! What a browser ignores, as a name that nothing has, cuts nothing here too.

use super::cad2d::{box_of, contours, parse_svg_transform, svg_length, svg_shapes, svg_xf_apply, svg_xf_mul, Seek, SvgFrame, SvgPaint, SvgReading, SvgShape, SvgXf};
use super::svg_paint::{declared, Defs, Rgba};
use super::svg_use::Index;
use super::XmlTag;
use crate::import::GlbImportWarnings;
use crate::painted::{flat_where, Cover};
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::fmt::Write as _;
use std::rc::Rc;

type Outlines = Vec<Vec<(f64, f64)>>;
/// Left, bottom, right and top.
type Edge = [f64; 4];

/// One clip in another one. Real drawings go two or three deep.
const DEEPEST: usize = 32;
/// How much the clips of a drawing can take to work out: about one for each corner, and some seconds in all.
const MOST_WORK: usize = 4_000_000;
/// What working out one more clip takes, however small it is.
const CLIP_WORK: usize = 100;

/// Why a clip or a mask is not used, each with a bit of [`Cut::missing`].
const REASONS: [(u16, &str); 12] = [
    (GRAY, "a mask with gray or a color"),
    (FAINT, "a mask with something half transparent"),
    (GRADIENT, "a mask with a gradient"),
    (PATTERN, "a mask with a pattern or an unknown paint"),
    (IMAGE, "a mask with an image"),
    (TEXT, "a clip or a mask with a text"),
    (EFFECT, "a mask with a filter or a blend mode"),
    (DASHES, "a mask with dashes"),
    (ELSEWHERE, "a clip or a mask in another file"),
    (CSS, "a clip or a mask in CSS"),
    (SIZE, "a clip or a mask with an unknown size"),
    (EDGE, "a mask with a drawing over its edge"),
];
const GRAY: u16 = 1;
const FAINT: u16 = 1 << 1;
const GRADIENT: u16 = 1 << 2;
pub(super) const PATTERN: u16 = 1 << 3;
pub(super) const IMAGE: u16 = 1 << 4;
pub(super) const TEXT: u16 = 1 << 5;
pub(super) const EFFECT: u16 = 1 << 6;
const DASHES: u16 = 1 << 7;
const ELSEWHERE: u16 = 1 << 9;
const CSS: u16 = 1 << 10;
/// A length that is not read, or the box of a text or an image.
pub(super) const SIZE: u16 = 1 << 8;
/// The drawing is refused then, so it has no text of its own.
const TOO_MUCH: u16 = 1 << 12;
pub(super) const EDGE: u16 = 1 << 13;

/// What cuts a shape: the number of an area, where 0 is the whole plane, and why some of its clips are not in it.
#[derive(Clone, Copy)]
pub(super) struct Cut {
    area: usize,
    pub missing: u16,
}

impl Cut {
    pub const NONE: Self = Self { area: 0, missing: 0 };

    pub const fn missing(missing: u16) -> Self {
        Self { area: 0, missing }
    }

    pub fn is_whole(self) -> bool {
        self.area == 0
    }

    pub fn tell(self, left_out: &mut GlbImportWarnings) {
        for (_, what) in REASONS.iter().filter(|(bit, _)| self.missing & bit != 0) {
            left_out.note(&format!("has {what}, so the shapes that it cuts came in whole"));
        }
    }
}

struct Area {
    outlines: Outlines,
    even_odd: bool,
    edge: Edge,
}

impl Area {
    fn new(outlines: Outlines, even_odd: bool) -> Self {
        Self { edge: edge_of(&outlines), outlines, even_odd }
    }

    fn each_side(&self, see: &mut dyn FnMut((f64, f64), (f64, f64))) {
        for line in &self.outlines {
            for (at, &a) in line.iter().enumerate() {
                see(a, line[(at + 1) % line.len()]);
            }
        }
    }

    fn covers(&self, (x, y): (f64, f64)) -> bool {
        let mut turns = 0;
        self.each_side(&mut |a, b| {
            if (a.1 <= y) != (b.1 <= y) && a.0 + (y - a.1) / (b.1 - a.1) * (b.0 - a.0) > x {
                turns += if b.1 > a.1 { 1 } else { -1 };
            }
        });
        if self.even_odd { turns % 2 != 0 } else { turns != 0 }
    }
}

fn edge_of(outlines: &Outlines) -> Edge {
    box_of(outlines.iter().flatten())
}

/// What an area leaves of what is in a box.
enum Left {
    All,
    Nothing,
    /// The outlines of the area around the box.
    Part(Outlines),
}

/// Whether a clip cuts a drawing at all, by its text. Without one, nothing here runs.
pub(super) fn has_cuts(xml: &str) -> bool {
    xml.contains("clip-path") || xml.contains("mask")
}

/// The name in `clip-path="url(#name)"` or in the same of a style.
pub(super) fn reference<'t>(tag: &'t XmlTag, style: &'t str, property: &str) -> Option<&'t str> {
    let link = declared(style, property).or_else(|| tag.attr(property))?.trim().strip_prefix("url(")?;
    link.split(')').next()?.trim().trim_matches(['"', '\'']).strip_prefix('#')
}

/// The clips and masks of one drawing, and what each one leaves.
pub(super) struct Cutter<'a> {
    file: &'a Index<'a>,
    defs: &'a Defs,
    has_style_sheet: bool,
    areas: RefCell<Vec<Rc<Area>>>,
    /// What each clip is in each place, and what two areas have in common.
    known: RefCell<HashMap<String, usize>>,
    /// What each one of these is.
    cuts: RefCell<Vec<Cut>>,
    /// The clips that are being worked out, each for the one before it.
    open: RefCell<Vec<usize>>,
    /// The first of those that another one asked for again.
    loops_to: Cell<usize>,
    work_left: Cell<usize>,
    /// Whether some clip took more than there is, and the drawing cannot be shown as it is.
    pub gave_up: Cell<bool>,
}

impl<'a> Cutter<'a> {
    pub fn new(file: &'a Index<'a>, defs: &'a Defs, has_style_sheet: bool) -> Self {
        let plane = Rc::new(Area { outlines: Vec::new(), even_odd: false, edge: [f64::NEG_INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::INFINITY] });
        Self { file, defs, has_style_sheet, areas: RefCell::new(vec![plane]), known: RefCell::default(), cuts: RefCell::default(), open: RefCell::default(), loops_to: Cell::new(usize::MAX), work_left: Cell::new(MOST_WORK), gave_up: Cell::new(false) }
    }

    /// Take this much of the work that is left, or say that it is too much. Then nothing more is worked out.
    pub fn spend(&self, work: usize) -> Result<(), u16> {
        match self.work_left.get().checked_sub(work) {
            Some(left) => {
                self.work_left.set(left);
                Ok(())
            }
            None => Err(self.give_up()),
        }
    }

    fn give_up(&self) -> u16 {
        self.work_left.set(0);
        self.gave_up.set(true);
        TOO_MUCH
    }

    /// Whether an element names a clip or a mask.
    pub fn has_name_for(&self, tag: &XmlTag) -> bool {
        let style = self.defs.style(tag);
        ["clip-path", "mask"].iter().any(|name| reference(tag, &style, name).is_some())
    }

    fn area(&self, number: usize) -> Rc<Area> {
        Rc::clone(&self.areas.borrow()[number])
    }

    fn add(&self, area: Area) -> Cut {
        let mut areas = self.areas.borrow_mut();
        areas.push(Rc::new(area));
        Cut { area: areas.len() - 1, missing: 0 }
    }

    /// What cuts an element, with what cuts everything `around` it. `xf` is its own place on the page, and `size` gives
    /// its box there. In a clip, a mask counts for nothing.
    pub fn on(&self, tag: &XmlTag, around: Cut, xf: SvgXf, room: [f64; 2], in_clip: bool, size: &dyn Fn() -> Result<Edge, u16>) -> Cut {
        let style = self.defs.style(tag);
        let mut cut = around;
        for name in &["clip-path", "mask"][..if in_clip { 1 } else { 2 }] {
            let Some(value) = declared(&style, name).or_else(|| tag.attr(name).map(str::trim)) else { continue };
            let own = self.read(value, *name == "mask", xf, room, size);
            let both = self.both(cut.area, own.area).unwrap_or_else(|missing| Cut { area: cut.area, missing });
            cut = Cut { area: both.area, missing: cut.missing | own.missing | both.missing };
        }
        cut
    }

    fn recall(&self, key: &str) -> Option<Cut> {
        self.known.borrow().get(key).map(|&at| self.cuts.borrow()[at])
    }

    fn keep(&self, key: String, cut: Cut) {
        let mut cuts = self.cuts.borrow_mut();
        self.known.borrow_mut().insert(key, cuts.len());
        cuts.push(cut);
    }

    /// What `clip-path` or `mask` with this value leaves.
    fn read(&self, value: &str, is_mask: bool, xf: SvgXf, room: [f64; 2], size: &dyn Fn() -> Result<Edge, u16>) -> Cut {
        let nothing = Cut::NONE;
        let Some(link) = value.strip_prefix("url(") else {
            // A word alone, such as `none`, cuts nothing.
            return if value.contains('(') { Cut::missing(CSS) } else { nothing };
        };
        let (name, more) = link.split_once(')').unwrap_or((link, ""));
        let Some(id) = name.trim().trim_matches(['"', '\'']).strip_prefix('#') else { return Cut::missing(ELSEWHERE) };
        let Some(&start) = self.file.ids.get(id) else { return nothing };
        let Some(tag) = self.file.tag(start).filter(|tag| tag.local_name() == if is_mask { "mask" } else { "clipPath" }) else { return nothing };
        let style = self.defs.style(tag);
        let says = |name: &str| declared(&style, name).or_else(|| tag.attr(name).map(str::trim));
        // A browser takes a clip that is off, or written so, for one that is not there.
        if says("display") == Some("none") || (!is_mask && !more.trim().is_empty()) {
            return nothing;
        }
        let depth = self.open.borrow().len();
        if let Some(at) = self.open.borrow().iter().position(|open| *open == start) {
            self.loops_to.set(self.loops_to.get().min(at));
            return nothing;
        }
        if depth >= DEEPEST {
            return Cut::missing(self.give_up());
        }
        let is_box = |name: &str, usual: bool| tag.attr(name).map_or(usual, |units| units.trim() == "objectBoundingBox");
        let units = if is_mask { [is_box("maskUnits", true), is_box("maskContentUnits", false)] } else { [is_box("clipPathUnits", false); 2] };
        // What cuts the clip itself can take its size from the shape too.
        let is_cut = !is_mask && says("clip-path").is_some();
        let around = if is_cut || units.contains(&true) { size() } else { Ok([0.0; 4]) };
        let around = match around {
            Ok(around) => Some(around),
            Err(_) if is_cut && !units[0] => None,
            // The edge of a mask that says nothing about it is outside of the shape, so only a wide stroke would miss it.
            Err(SIZE) if is_mask && !units[1] && ["x", "y", "width", "height"].iter().all(|side| tag.attr(side).is_none()) => None,
            Err(missing) => return Cut::missing(missing),
        };
        let is_alpha = is_mask && (more.contains("alpha") || says("mask-type") == Some("alpha"));
        let mut key = format!("{start} {is_alpha}");
        for place in xf.iter().chain(&room).chain(around.iter().flatten()) {
            _ = write!(key, " {:x}", place.to_bits());
        }
        if let Some(cut) = self.recall(&key) {
            return cut;
        }

        self.open.borrow_mut().push(start);
        let before = self.loops_to.replace(usize::MAX);
        let fitted = |is_box: bool| around.filter(|_| is_box).map_or(xf, |[left, top, right, bottom]| svg_xf_mul(xf, [right - left, 0.0, 0.0, bottom - top, left, top]));
        let cut = if is_mask {
            self.mask(start, tag, is_alpha, (around.is_some()).then(|| fitted(units[0])), units[0], fitted(units[1]), room)
        } else {
            self.clip(start, tag, xf, around.filter(|_| units[0]), room, size)
        };
        let cut = cut.unwrap_or_else(Cut::missing);
        self.open.borrow_mut().pop();
        // In a loop that starts outside of it, it is not what it is alone.
        let own = Some(self.loops_to.get()).filter(|at| *at < depth);
        if own.is_none() {
            self.keep(key, cut);
        }
        self.loops_to.set(before.min(own.unwrap_or(usize::MAX)));
        cut
    }

    /// The shapes in a clip or a mask.
    fn shapes_in(&self, start: usize, xf: SvgXf, room: [f64; 2], seek: Seek) -> Result<Vec<SvgShape>, u16> {
        let (events, bytes) = self.file.inside(start, seek == Seek::Clip);
        self.spend(CLIP_WORK + 3 * events.len() + bytes / 64)?;
        let paint = self.file.path_to(start).into_iter().fold(SvgPaint::INITIAL, |paint, tag| paint.on(tag, self.has_style_sheet, Some(self.defs)).shown());
        let root = SvgFrame { xf, paint, room: Some(room), edge: None, cut: Cut::NONE };
        let how = SvgReading { has_style_sheet: self.has_style_sheet, defs: Some(self.defs), cutter: Some(self), seek };
        let read = svg_shapes(&events, root, &how, &mut GlbImportWarnings::default());
        let missing = read.shapes.iter().fold(read.missing, |missing, shape| missing | shape.cut.missing);
        for shape in &read.shapes {
            self.spend(shape.lines.iter().map(|(points, _)| points.len()).sum())?;
        }
        if missing == 0 { Ok(read.shapes) } else { Err(missing) }
    }

    fn clip(&self, start: usize, tag: &XmlTag, xf: SvgXf, around: Option<Edge>, room: [f64; 2], size: &dyn Fn() -> Result<Edge, u16>) -> Result<Cut, u16> {
        let mut own = svg_xf_mul(xf, tag.attr("transform").map_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0], parse_svg_transform));
        if let Some([left, top, right, bottom]) = around {
            own = svg_xf_mul(own, [right - left, 0.0, 0.0, bottom - top, left, top]);
        }
        let mut parts = Vec::new();
        for shape in self.shapes_in(start, own, room, Seek::Clip)? {
            self.add_part(&mut parts, contours(shape.lines).collect(), shape.paint.clip_even_odd, shape.cut)?;
        }
        let area = match parts.pop() {
            // One shape is as it is.
            Some((outlines, even_odd)) if parts.is_empty() => Area::new(outlines, even_odd),
            last => {
                parts.extend(last);
                Area::new(self.join(&parts, &|_, over| !over.is_empty())?, false)
            }
        };
        // What cuts the clip itself is in the place of the shape.
        let cut = self.on(tag, Cut::NONE, xf, room, true, size);
        let both = self.both(self.add(area).area, cut.area)?;
        if cut.missing == 0 { Ok(both) } else { Err(cut.missing) }
    }

    /// `edge` is what puts the sides of the mask in their place, where they are parts of 1 or lengths.
    #[expect(clippy::too_many_arguments, reason = "one call, and each value is another place")]
    fn mask(&self, start: usize, tag: &XmlTag, is_alpha: bool, edge: Option<SvgXf>, in_parts: bool, xf: SvgXf, room: [f64; 2]) -> Result<Cut, u16> {
        // The first part is the edge of the mask, or the whole plane without one.
        let (mut parts, mut shows) = (vec![(Vec::new(), false)], vec![false]);
        if let Some(edge) = edge {
            let mut sides = [-0.1, -0.1, 1.2, 1.2];
            for (at, side) in sides.iter_mut().enumerate() {
                let whole = if in_parts { 1.0 } else { room[at % 2] };
                *side = tag.attr(["x", "y", "width", "height"][at]).map_or(Some(*side * whole), |text| svg_length(text, Some(whole))).ok_or(SIZE)?;
            }
            let [x, y, wide, high] = sides;
            parts[0].0.push([(x, y), (x + wide, y), (x + wide, y + high), (x, y + high)].map(|(x, y)| svg_xf_apply(edge, x, y)).to_vec());
        }
        for mut shape in self.shapes_in(start, xf, room, Seek::Mask)? {
            let paint = shape.paint;
            let ink = shape.ink();
            // The stroke lies over the fill.
            for (color, (_, is_gradient), is_stroke) in [(paint.colors()[0], paint.fill_color, false), (paint.colors()[1], paint.stroke_color, true)] {
                let outlines = match is_stroke {
                    true => ink.clone(),
                    false if shape.is_filled() => contours(std::mem::take(&mut shape.lines)).collect(),
                    false => continue,
                };
                if outlines.is_empty() || color[3] <= 0.0 {
                    continue;
                }
                if is_gradient {
                    return Err(GRADIENT);
                }
                if is_stroke && paint.dashed {
                    return Err(DASHES);
                }
                shows.push(is_white(color, is_alpha)?);
                self.add_part(&mut parts, outlines, paint.even_odd && !is_stroke, shape.cut)?;
            }
        }
        // The highest shape there says whether it shows, and nothing does outside of the edge.
        let outlines = self.join(&parts, &|_, over| over.last().is_some_and(|&last| shows[last]) && (edge.is_none() || over[0] == 0))?;
        Ok(self.add(Area::new(outlines, false)))
    }

    /// Add what is left of a shape.
    fn add_part(&self, parts: &mut Vec<(Outlines, bool)>, outlines: Outlines, even_odd: bool, cut: Cut) -> Result<(), u16> {
        let (outlines, is_cut) = self.cut(outlines, even_odd, cut)?;
        parts.push((outlines, even_odd && !is_cut));
        Ok(())
    }

    /// The outlines of where `shows`, which gets the size of a spot and the parts that are there.
    fn join(&self, parts: &[(Outlines, bool)], shows: &dyn Fn(f64, &[usize]) -> bool) -> Result<Outlines, u16> {
        let parts: Vec<Cover> = parts.iter().map(|(outlines, even_odd)| (&outlines[..], *even_odd)).collect();
        let sides: usize = parts.iter().map(|(outlines, _)| corners_of(outlines)).sum();
        // More of them take longer each. In the WebAssembly module a usize is too small for the square.
        self.spend(sides.saturating_add((sides as u64 * sides as u64 / 20_000) as usize))?;
        Ok(flat_where(&parts, shows).map_err(|_| self.give_up())?.outlines())
    }

    /// The area that two areas have in common.
    fn both(&self, one: usize, other: usize) -> Result<Cut, u16> {
        if one == 0 || other == 0 || one == other {
            return Ok(Cut { area: one.max(other), missing: 0 });
        }
        let key = format!("{one}&{other}");
        if let Some(cut) = self.recall(&key) {
            return Ok(cut);
        }
        let area = self.area(one);
        let (outlines, is_cut) = self.cut(area.outlines.clone(), area.even_odd, Cut { area: other, missing: 0 })?;
        let cut = if is_cut { self.add(Area::new(outlines, false)) } else { Cut { area: one, missing: 0 } };
        self.keep(key, cut);
        Ok(cut)
    }

    /// What is left of a shape, and whether that is less than all of it. Then its outlines do not cross.
    pub fn cut(&self, outlines: Outlines, even_odd: bool, cut: Cut) -> Result<(Outlines, bool), u16> {
        if cut.is_whole() || outlines.is_empty() {
            return Ok((outlines, false));
        }
        let around = match self.near(&self.area(cut.area), edge_of(&outlines))? {
            Left::All => return Ok((outlines, false)),
            Left::Nothing => return Ok((Vec::new(), true)),
            Left::Part(around) => around,
        };
        // How much of the shape there is, and how much of it goes.
        let sizes = Cell::new((0.0, 0.0));
        let parts = [(outlines, even_odd), (around, self.area(cut.area).even_odd)];
        let left = self.join(&parts, &|size, over| {
            if over.first() == Some(&0) {
                let (all, gone) = sizes.get();
                sizes.set((all + size, if over.len() == 1 { gone + size } else { gone }));
            }
            over == [0, 1]
        })?;
        let (all, gone) = sizes.get();
        let [(outlines, _), _] = parts;
        Ok(if gone <= 1e-9 * all { (outlines, false) } else { (left, true) })
    }

    /// What an area leaves in a box, and its outlines there. Far away from the box only their turns count.
    fn near(&self, area: &Area, inside: Edge) -> Result<Left, u16> {
        let [left, bottom, right, top] = inside;
        let edge = area.edge;
        if !(edge[0] < right && edge[2] > left && edge[1] < top && edge[3] > bottom) {
            return Ok(Left::Nothing);
        }
        self.spend(corners_of(&area.outlines) / 8)?;
        // A side along the edge of the box cuts nothing.
        let (wide, high) = (right - left, top - bottom);
        let slack = 1e-9 * wide.max(high);
        let (low, far) = ((left + slack, bottom + slack), (right - slack, top - slack));
        let mut enters = false;
        area.each_side(&mut |a, b| {
            if a.0.max(b.0) <= low.0 || a.0.min(b.0) >= far.0 || a.1.max(b.1) <= low.1 || a.1.min(b.1) >= far.1 {
                return;
            }
            let side = |x: f64, y: f64| (b.0 - a.0) * (y - a.1) - (b.1 - a.1) * (x - a.0);
            let corners = [side(low.0, low.1), side(far.0, low.1), side(far.0, far.1), side(low.0, far.1)];
            enters |= corners.iter().any(|side| *side > 0.0) && corners.iter().any(|side| *side < 0.0);
        });
        if !enters {
            return Ok(if area.covers(((left + right) / 2.0, (bottom + top) / 2.0)) { Left::All } else { Left::Nothing });
        }
        let room = [left - wide * 0.05 - slack, bottom - high * 0.05 - slack, right + wide * 0.05 + slack, top + high * 0.05 + slack];
        Ok(Left::Part(area.outlines.iter().map(|line| within(line, room)).collect()))
    }

    /// The box of a shape, and what is left of it.
    pub fn edge(&self, cut: Cut, [left, bottom, right, top]: Edge) -> Edge {
        let edge = self.areas.borrow()[cut.area].edge;
        [left.max(edge[0]), bottom.max(edge[1]), right.min(edge[2]), top.min(edge[3])]
    }
}

fn corners_of(outlines: &[Vec<(f64, f64)>]) -> usize {
    outlines.iter().map(Vec::len).sum()
}

/// An outline without what lies outside of a box. It goes along the box there, so it turns as often around each point inside.
fn within(line: &[(f64, f64)], room: Edge) -> Vec<(f64, f64)> {
    let mut line = line.to_vec();
    for (at, limit) in room.into_iter().enumerate() {
        let is_upright = at % 2 == 0;
        let past = |p: (f64, f64)| (if is_upright { p.0 } else { p.1 } - limit) * if at < 2 { -1.0 } else { 1.0 };
        let mut kept = Vec::with_capacity(line.len());
        for (i, &a) in line.iter().enumerate() {
            let b = line[(i + 1) % line.len()];
            let (from, to) = (past(a), past(b));
            if from <= 0.0 {
                kept.push(a);
            }
            if (from < 0.0 && to > 0.0) || (from > 0.0 && to < 0.0) {
                let part = from / (from - to);
                let (x, y) = (a.0 + (b.0 - a.0) * part, a.1 + (b.1 - a.1) * part);
                kept.push(if is_upright { (limit, y) } else { (x, limit) });
            }
        }
        line = kept;
    }
    line
}

/// Whether what a mask paints in this color shows what is under it.
fn is_white([r, g, b, a]: Rgba, is_alpha: bool) -> Result<bool, u16> {
    // As far from white as a person sees no difference.
    const NEAR: f32 = 0.02;
    if a < 1.0 - NEAR {
        return Err(FAINT);
    }
    if is_alpha || r.min(g).min(b) > 1.0 - NEAR {
        return Ok(true);
    }
    if r.max(g).max(b) < NEAR { Ok(false) } else { Err(GRAY) }
}
