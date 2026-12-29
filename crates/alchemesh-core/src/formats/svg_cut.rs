//! What the clips and the masks of an SVG leave of its shapes.
//!
//! Each one becomes an area on the page once, and a shape in several of them is cut by what they have in common.
//! What a browser ignores, as a name that nothing has, cuts nothing here too.

use super::cad2d::{box_of, contours, parse_svg_transform, svg_length, svg_shapes, svg_xf_apply, svg_xf_mul, Seek, SvgFrame, SvgPaint, SvgReading, SvgShape, SvgXf};
use super::stroke2d::outline;
use super::svg_paint::{declared, Defs, Rgba};
use super::svg_use::Index;
use super::XmlTag;
use crate::import::GlbImportWarnings;
use crate::painted::flat_where;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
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
const REASONS: [(u16, &str); 14] = [
    (GRAY, "a mask with gray or another color than black and white"),
    (FAINT, "a mask with something half transparent"),
    (GRADIENT, "a mask with a gradient"),
    (PATTERN, "a mask with a pattern, or with a paint that is not there"),
    (IMAGE, "a mask with an image"),
    (TEXT, "a clip or a mask with a text"),
    (EFFECT, "a mask with a filter or a blend mode"),
    (DASHES, "a mask with dashes"),
    (LENGTH, "a clip or a mask with a length that is not known"),
    (ELSEWHERE, "a clip or a mask in another file"),
    (CSS, "a clip or a mask that is written in CSS"),
    (SIZE, "a clip or a mask that takes its size from a text or an image"),
    (TOO_MUCH, "clips or masks with too many parts"),
    (EDGE, "a mask with a drawing that goes over its edge"),
];
const GRAY: u16 = 1;
const FAINT: u16 = 1 << 1;
const GRADIENT: u16 = 1 << 2;
pub(super) const PATTERN: u16 = 1 << 3;
pub(super) const IMAGE: u16 = 1 << 4;
pub(super) const TEXT: u16 = 1 << 5;
pub(super) const EFFECT: u16 = 1 << 6;
const DASHES: u16 = 1 << 7;
pub(super) const LENGTH: u16 = 1 << 8;
const ELSEWHERE: u16 = 1 << 9;
const CSS: u16 = 1 << 10;
pub(super) const SIZE: u16 = 1 << 11;
pub(super) const TOO_MUCH: u16 = 1 << 12;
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
        Self { edge: box_of(outlines.iter().flatten()), outlines, even_odd }
    }

    fn sides(&self) -> impl Iterator<Item = ((f64, f64), (f64, f64))> + '_ {
        self.outlines.iter().flat_map(|line| line.iter().zip(line.iter().cycle().skip(1))).map(|(&a, &b)| (a, b))
    }

    fn covers(&self, (x, y): (f64, f64)) -> bool {
        let crossed = self.sides().filter(|(a, b)| (a.1 <= y) != (b.1 <= y) && a.0 + (y - a.1) / (b.1 - a.1) * (b.0 - a.0) > x);
        let turns: i32 = crossed.map(|(a, b)| if b.1 > a.1 { 1 } else { -1 }).sum();
        if self.even_odd { turns % 2 != 0 } else { turns != 0 }
    }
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
    known: RefCell<HashMap<Vec<u64>, Cut>>,
    /// The clips that are being worked out, each for the one before it.
    open: RefCell<Vec<usize>>,
    /// The first of those that another one asked for again.
    loops_to: Cell<usize>,
    work_left: Cell<usize>,
}

impl<'a> Cutter<'a> {
    pub fn new(file: &'a Index<'a>, defs: &'a Defs, has_style_sheet: bool) -> Self {
        let plane = Rc::new(Area { outlines: Vec::new(), even_odd: false, edge: [f64::NEG_INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::INFINITY] });
        Self { file, defs, has_style_sheet, areas: RefCell::new(vec![plane]), known: RefCell::default(), open: RefCell::default(), loops_to: Cell::new(usize::MAX), work_left: Cell::new(MOST_WORK) }
    }

    /// Take this much of the work that is left, or say that it is too much.
    pub fn spend(&self, work: usize) -> Result<(), u16> {
        let left = self.work_left.get().checked_sub(work);
        self.work_left.set(left.unwrap_or(0));
        left.map(|_| ()).ok_or(TOO_MUCH)
    }

    /// Whether an element names a clip or a mask.
    pub fn has_name_for(&self, tag: &XmlTag) -> bool {
        let style = self.defs.style(tag);
        ["clip-path", "mask"].iter().any(|name| reference(tag, &style, name).is_some())
    }

    /// The same for cutting outlines with this many sides. More of them take longer each.
    fn spend_on(&self, sides: usize) -> Result<(), u16> {
        self.spend(sides.saturating_add(sides.saturating_mul(sides) / 20_000))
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

    /// What `clip-path` or `mask` with this value leaves.
    fn read(&self, value: &str, is_mask: bool, xf: SvgXf, room: [f64; 2], size: &dyn Fn() -> Result<Edge, u16>) -> Cut {
        let nothing = Cut::NONE;
        let Some(link) = value.strip_prefix("url(") else {
            let is_none = ["none", "inherit", "initial", "unset", ""].iter().any(|none| value.eq_ignore_ascii_case(none));
            return if is_none { nothing } else { Cut::missing(CSS) };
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
            return Cut::missing(TOO_MUCH);
        }
        let is_box = |name: &str, usual: bool| tag.attr(name).map_or(usual, |units| units.trim() == "objectBoundingBox");
        let units = if is_mask { [is_box("maskUnits", true), is_box("maskContentUnits", false)] } else { [is_box("clipPathUnits", false); 2] };
        let around = if units.contains(&true) { size() } else { Ok([0.0; 4]) };
        let around = match around {
            Ok(around) => Some(around),
            // The edge of a mask that says nothing about it is outside of the shape, so only a wide stroke would miss it.
            Err(SIZE) if is_mask && !units[1] && ["x", "y", "width", "height"].iter().all(|side| tag.attr(side).is_none()) => None,
            Err(missing) => return Cut::missing(missing),
        };
        let is_alpha = is_mask && (more.contains("alpha") || says("mask-type").is_some_and(|kind| kind.eq_ignore_ascii_case("alpha")));
        let places = xf.iter().chain(&room).chain(around.iter().flatten()).map(|place| place.to_bits());
        let key: Vec<u64> = [start as u64, u64::from(is_alpha)].into_iter().chain(places).collect();
        if let Some(cut) = self.known.borrow().get(&key) {
            return *cut;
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
            self.known.borrow_mut().insert(key, cut);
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
        self.spend(read.shapes.iter().flat_map(|shape| &shape.lines).map(|(points, _)| points.len()).sum())?;
        if missing == 0 { Ok(read.shapes) } else { Err(missing) }
    }

    fn clip(&self, start: usize, tag: &XmlTag, xf: SvgXf, around: Option<Edge>, room: [f64; 2], size: &dyn Fn() -> Result<Edge, u16>) -> Result<Cut, u16> {
        let mut own = svg_xf_mul(xf, tag.attr("transform").map_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0], parse_svg_transform));
        if let Some([left, top, right, bottom]) = around {
            own = svg_xf_mul(own, [right - left, 0.0, 0.0, bottom - top, left, top]);
        }
        let mut parts = Vec::new();
        for shape in self.shapes_in(start, own, room, Seek::Clip)? {
            let even_odd = shape.paint.clip_even_odd;
            parts.push(match self.cut(contours(shape.lines).collect(), even_odd, shape.cut)? {
                (outlines, true) => (outlines, false),
                (outlines, false) => (outlines, even_odd),
            });
        }
        let area = match &mut parts[..] {
            [(outlines, even_odd)] => Area::new(std::mem::take(outlines), *even_odd),
            _ => Area::new(self.join(&parts, |_, _| true)?, false),
        };
        // What cuts the clip itself is in the place of the shape.
        let cut = self.on(tag, Cut::NONE, xf, room, true, size);
        let both = self.both(self.add(area).area, cut.area)?;
        if cut.missing == 0 { Ok(both) } else { Err(cut.missing) }
    }

    /// `edge` is what puts the sides of the mask in their place, where they are parts of 1 or lengths.
    #[expect(clippy::too_many_arguments, reason = "one call, and each value is another place")]
    fn mask(&self, start: usize, tag: &XmlTag, is_alpha: bool, edge: Option<SvgXf>, in_parts: bool, xf: SvgXf, room: [f64; 2]) -> Result<Cut, u16> {
        let mut parts: Vec<(Outlines, bool)> = Vec::new();
        let mut shows = Vec::new();
        for shape in self.shapes_in(start, xf, room, Seek::Mask)? {
            let paint = shape.paint;
            let [fill, stroke] = paint.colors();
            let mut layers = Vec::new();
            if paint.strokes() && paint.pen.width > 0.0 && stroke[3] > 0.0 {
                if paint.dashed {
                    return Err(DASHES);
                }
                let outlines: Outlines = shape.lines.iter().flat_map(|(points, closed)| outline(points, *closed, paint.pen)).collect();
                layers.push((outlines, false, paint.stroke_color.1, stroke));
            }
            if shape.is_filled() && fill[3] > 0.0 {
                layers.push((contours(shape.lines).collect(), paint.even_odd, paint.fill_color.1, fill));
            }
            // The stroke lies over the fill.
            for (outlines, even_odd, is_gradient, color) in layers.into_iter().rev() {
                if is_gradient {
                    return Err(GRADIENT);
                }
                let is_white = is_white(color, is_alpha)?;
                let (outlines, is_cut) = self.cut(outlines, even_odd, shape.cut)?;
                parts.push((outlines, even_odd && !is_cut));
                shows.push(is_white);
            }
        }
        let mut first = 0;
        if let Some(edge) = edge {
            let side = |name: &str, usual: f64, whole: f64| {
                let whole = if in_parts { 1.0 } else { whole };
                tag.attr(name).map_or(Some(usual * whole), |text| svg_length(text, Some(whole))).ok_or(LENGTH)
            };
            let (x, y) = (side("x", -0.1, room[0])?, side("y", -0.1, room[1])?);
            let (right, bottom) = (x + side("width", 1.2, room[0])?, y + side("height", 1.2, room[1])?);
            parts.insert(0, (vec![[(x, y), (right, y), (right, bottom), (x, bottom)].map(|(x, y)| svg_xf_apply(edge, x, y)).to_vec()], false));
            shows.insert(0, false);
            first = 1;
        }
        // The highest shape there says whether it shows, and nothing does outside of the edge.
        let outlines = self.join(&parts, |over, last| shows[last] && (first == 0 || over[0] == 0))?;
        Ok(self.add(Area::new(outlines, false)))
    }

    /// The outlines of where `shows`, which gets the parts that are there and the highest of them.
    fn join(&self, parts: &[(Outlines, bool)], shows: impl Fn(&[usize], usize) -> bool) -> Result<Outlines, u16> {
        self.spend_on(parts.iter().flat_map(|(outlines, _)| outlines).map(Vec::len).sum())?;
        let flat = flat_where(parts.iter().map(|(outlines, even_odd)| (&outlines[..], *even_odd)), |_, over| over.last().is_some_and(|&last| shows(over, last)));
        Ok(flat.map_err(|_| TOO_MUCH)?.outlines())
    }

    /// The area that two areas have in common.
    fn both(&self, one: usize, other: usize) -> Result<Cut, u16> {
        if one == 0 || other == 0 || one == other {
            return Ok(Cut { area: one.max(other), missing: 0 });
        }
        let key = vec![one.min(other) as u64, one.max(other) as u64];
        if let Some(cut) = self.known.borrow().get(&key) {
            return Ok(*cut);
        }
        let area = self.area(one);
        let (outlines, is_cut) = self.cut(area.outlines.clone(), area.even_odd, Cut { area: other, missing: 0 })?;
        let cut = if is_cut { self.add(Area::new(outlines, false)) } else { Cut { area: one, missing: 0 } };
        self.known.borrow_mut().insert(key, cut);
        Ok(cut)
    }

    /// What is left of a shape, and whether that is less than all of it. Then its outlines do not cross.
    pub fn cut(&self, outlines: Outlines, even_odd: bool, cut: Cut) -> Result<(Outlines, bool), u16> {
        if cut.is_whole() || outlines.is_empty() {
            return Ok((outlines, false));
        }
        let around = match self.near(&self.area(cut.area), box_of(outlines.iter().flatten()))? {
            Left::All => return Ok((outlines, false)),
            Left::Nothing => return Ok((Vec::new(), true)),
            Left::Part(around) => around,
        };
        self.spend_on(outlines.iter().chain(&around).map(Vec::len).sum())?;
        // How much of the shape there is, and how much of it goes.
        let sizes = Cell::new((0.0, 0.0));
        let is_even_odd = self.area(cut.area).even_odd;
        let flat = flat_where([(&outlines[..], even_odd), (&around[..], is_even_odd)].into_iter(), |size, over| {
            if over.first() == Some(&0) {
                let (all, gone) = sizes.get();
                sizes.set((all + size, if over.len() == 1 { gone + size } else { gone }));
            }
            over == [0, 1]
        });
        let left = flat.map_err(|_| TOO_MUCH)?.outlines();
        let (all, gone) = sizes.get();
        if gone <= 1e-9 * all { Ok((outlines, false)) } else { Ok((left, true)) }
    }

    /// What an area leaves in a box, and its outlines there. Far away from the box only their turns count.
    fn near(&self, area: &Area, inside: Edge) -> Result<Left, u16> {
        let [left, bottom, right, top] = inside;
        let edge = area.edge;
        if !(edge[0] < right && edge[2] > left && edge[1] < top && edge[3] > bottom) {
            return Ok(Left::Nothing);
        }
        self.spend(area.outlines.iter().map(Vec::len).sum::<usize>() / 8)?;
        // A side along the edge of the box cuts nothing.
        let (wide, high) = (right - left, top - bottom);
        let slack = 1e-9 * wide.max(high);
        let (low, far) = ((left + slack, bottom + slack), (right - slack, top - slack));
        let enters = |(a, b): ((f64, f64), (f64, f64))| {
            if a.0.max(b.0) <= low.0 || a.0.min(b.0) >= far.0 || a.1.max(b.1) <= low.1 || a.1.min(b.1) >= far.1 {
                return false;
            }
            let side = |x: f64, y: f64| (b.0 - a.0) * (y - a.1) - (b.1 - a.1) * (x - a.0);
            let corners = [side(low.0, low.1), side(far.0, low.1), side(far.0, far.1), side(low.0, far.1)];
            corners.iter().any(|side| *side > 0.0) && corners.iter().any(|side| *side < 0.0)
        };
        if !area.sides().any(enters) {
            return Ok(if area.covers(((left + right) / 2.0, (bottom + top) / 2.0)) { Left::All } else { Left::Nothing });
        }
        let room = [left - wide * 0.05 - slack, bottom - high * 0.05 - slack, right + wide * 0.05 + slack, top + high * 0.05 + slack];
        Ok(Left::Part(area.outlines.iter().map(|line| within(line, room)).filter(|line| line.len() > 2).collect()))
    }

    /// The box of a shape, and what is left of it.
    pub fn edge(&self, cut: Cut, [left, bottom, right, top]: Edge) -> Edge {
        let edge = self.areas.borrow()[cut.area].edge;
        [left.max(edge[0]), bottom.max(edge[1]), right.min(edge[2]), top.min(edge[3])]
    }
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
