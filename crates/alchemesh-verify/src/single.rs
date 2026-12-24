//! Where readers that keep `f32` numbers put things.
//!
//! The rest of this crate adds up what the file says in `f64`. Blender, game engines and
//! GPUs round every number to `f32` first and round again after each step, so far from the
//! origin they can show an object somewhere else. How far depends on the numbers, on the
//! parents and on the order of the sums, and not on the distance alone. A move of a whole
//! number of `f32` steps is exact at any distance.
//!
//! This module repeats that arithmetic in the orders real readers use. Turning a quaternion
//! into a matrix leaves its numbers in doubt by a few `f32` steps, because every reader does
//! it its own way. When that doubt can carry a sum over the middle between two `f32` values,
//! both neighbours count. The error of the matrix itself does not, because the object has the
//! same matrix before and after the move.
use crate::glb::{length, Affine, Node, V3};

/// How a reader adds the three products and the translation of one coordinate.
#[derive(Clone, Copy)]
enum Order {
    /// `(x + z) + (y + t)` in glTF axes, as Blender multiplies matrices.
    Pairs,
    /// `((x + y) + z) + t`, as plain loops and shaders do.
    Steps,
    /// Added in `f64` and rounded once, as with fused multiplications.
    Once,
}

/// The last two readers compose everything in `f64` and only hand the result over in `f32`.
/// One normalizes rotations first, as Blender does. The other takes them as written, as
/// three.js does.
const READERS: usize = 5;
const ORDERS: [Order; READERS - 2] = [Order::Pairs, Order::Steps, Order::Once];
const AS_WRITTEN: usize = READERS - 1;

/// How many `f32` steps a number of a turned matrix can be off, per matrix on the way.
const TURN_DOUBT: f64 = 2.0;

/// One coordinate as a reader stores it.
#[derive(Clone, Copy, PartialEq)]
struct Spot {
    at: f32,
    /// Zero when every reader with this order gives the same number, otherwise how far away
    /// the number of another one can be.
    doubt: f64,
}

/// Distance from a positive `f32` to the next one.
fn spacing(v: f32) -> f64 {
    f64::from(f32::from_bits(v.to_bits().saturating_add(1))) - f64::from(v)
}

impl Order {
    /// `a · b + t`, with each number of `a` in doubt by `doubt`. Rounding never swaps two
    /// numbers, so the lowest products give the lowest sum.
    fn sum(self, a: [f32; 3], doubt: V3, b: [f32; 3], t: f32) -> Spot {
        let products = |side: f64| {
            [0, 1, 2].map(|i| {
                let b = f64::from(b[i]);
                f64::from(a[i]) * b + side * doubt[i] * b.abs()
            })
        };
        let [low, mid, high] = [-1.0, 0.0, 1.0].map(products);
        // Every sum that involves `t` rounds to steps as wide as those of `t`, and each of
        // them can go to the other neighbour on its own.
        let (at, open) = match self {
            Self::Pairs => {
                let side = |[_, y, _]: V3| y as f32 + t;
                let all = |[x, _, z]: V3| (x as f32 + z as f32) + side(mid);
                let open = [side(low) != side(high), all(low) != all(high)];
                (all(mid), open.into_iter().filter(|open| *open).count())
            }
            Self::Steps => {
                let all = |[x, y, z]: V3| x as f32 + y as f32 + z as f32 + t;
                (all(mid), usize::from(all(low) != all(high)))
            }
            Self::Once => {
                let all = |[x, y, z]: V3| (x + y + z + f64::from(t)) as f32;
                (all(mid), usize::from(all(low) != all(high)))
            }
        };
        let largest = mid
            .iter()
            .fold(at.abs().max(t.abs()), |m, v| m.max(v.abs() as f32));
        Spot {
            at,
            doubt: open as f64 * spacing(largest),
        }
    }
}

/// A transform as a reader keeps it.
#[derive(Clone, Copy, PartialEq)]
struct Placement {
    /// Rows of the linear part.
    rows: [[f32; 3]; 3],
    /// How far off the numbers of each column can be.
    doubt: V3,
    origin: [Spot; 3],
}

impl Placement {
    fn of(exact: &Affine, trusted: bool) -> Self {
        let turned = (0..3).any(|r| (0..3).any(|c| r != c && exact.cols[c][r] != 0.0));
        let steps = if turned && !trusted { TURN_DOUBT } else { 0.0 };
        Self {
            rows: [0, 1, 2].map(|r| [0, 1, 2].map(|c| exact.cols[c][r] as f32)),
            doubt: exact
                .cols
                .map(|c| steps * f64::from(f32::EPSILON) * length(c)),
            origin: exact.origin.map(|v| Spot {
                at: v as f32,
                doubt: 0.0,
            }),
        }
    }

    fn point(&self, p: [f32; 3], order: Order) -> [Spot; 3] {
        [0, 1, 2].map(|r| order.sum(self.rows[r], self.doubt, p, self.origin[r].at))
    }

    fn then(&self, child: &Self, order: Order) -> Self {
        let column = |c: usize| [0, 1, 2].map(|r| child.rows[r][c]);
        let own = |c: usize| length([0, 1, 2].map(|r| f64::from(self.rows[r][c])));
        let reach = own(0).max(own(1)).max(own(2));
        // Three products and two sums can add one more step.
        let inexact = self.doubt != [0.0; 3] || child.doubt != [0.0; 3];
        let more = if inexact {
            f64::from(f32::EPSILON)
        } else {
            0.0
        };
        Self {
            rows: [0, 1, 2]
                .map(|r| [0, 1, 2].map(|c| order.sum(self.rows[r], [0.0; 3], column(c), 0.0).at)),
            doubt: [0, 1, 2].map(|c| {
                let column = column(c).map(|v| f64::from(v.abs()));
                let above: f64 = (0..3)
                    .map(|k| (self.doubt[k] + more * own(k)) * column[k])
                    .sum();
                above + reach * child.doubt[c]
            }),
            origin: self.point(child.origin.map(|o| o.at), order),
        }
    }
}

/// One node as every reader places it.
#[derive(Clone, Copy, PartialEq)]
struct Seen([Placement; READERS]);

/// Every node of a file as the readers place it.
pub(crate) struct Sight {
    nodes: Vec<Seen>,
    parents: Vec<Option<usize>>,
}

/// The same node in two files, ready to compare.
pub(crate) struct Moved<'a> {
    from: &'a Seen,
    to: &'a Seen,
    /// Doubt about the parents that are not the same in both files.
    above: [V3; READERS],
}

fn add_doubt(all: &mut [V3; READERS], from: &Seen, to: &Seen) {
    for (all, (from, to)) in all.iter_mut().zip(from.0.iter().zip(&to.0)) {
        for (i, slot) in all.iter_mut().enumerate() {
            *slot = slot.max(from.origin[i].doubt).max(to.origin[i].doubt);
        }
    }
}

impl Sight {
    /// Takes parents before children.
    pub fn of(nodes: &[Node]) -> Self {
        let mut out: Vec<Seen> = Vec::with_capacity(nodes.len());
        for node in nodes {
            let above = node.parent.map(|p| out[p]);
            out.push(Seen(std::array::from_fn(|i| {
                let Some(order) = ORDERS.get(i) else {
                    let world = if i == AS_WRITTEN {
                        &node.as_written
                    } else {
                        &node.world
                    };
                    return Placement::of(world, true);
                };
                let own = Placement::of(&node.local, false);
                above.map_or(own, |above| above.0[i].then(&own, *order))
            })));
        }
        Self {
            nodes: out,
            parents: nodes.iter().map(|n| n.parent).collect(),
        }
    }

    pub fn moved<'a>(&'a self, at: usize, after: &'a Self, to: usize) -> Moved<'a> {
        let mut above = [[0.0; 3]; READERS];
        let mut pair = (self.parents[at], after.parents[to]);
        while let (Some(a), Some(b)) = pair {
            let (a_seen, b_seen) = (&self.nodes[a], &after.nodes[b]);
            // A parent that reads the same in both files shifts both sides alike.
            if a_seen == b_seen {
                break;
            }
            add_doubt(&mut above, a_seen, b_seen);
            pair = (self.parents[a], after.parents[b]);
        }
        Moved {
            from: &self.nodes[at],
            to: &after.nodes[to],
            above,
        }
    }
}

/// What the reader farthest from the request shows.
#[derive(Clone, Copy)]
pub(crate) struct Worst {
    /// Error of the displacement, with the doubt.
    pub off: f64,
    pub step: V3,
    /// It is the one that takes rotations as written.
    pub as_written: bool,
}

impl Worst {
    fn none(by: V3) -> Self {
        Self {
            off: 0.0,
            step: by,
            as_written: false,
        }
    }

    fn or(self, other: Self) -> Self {
        if other.off > self.off {
            other
        } else {
            self
        }
    }
}

impl Moved<'_> {
    /// The largest error of the displacement `by` of the pivot, over all readers.
    pub fn pivot(&self, by: V3) -> Worst {
        if self.from == self.to && by == [0.0; 3] {
            return Worst::none(by);
        }
        let seen = |i: usize| (self.from.0[i].origin, self.to.0[i].origin);
        farthest(seen, &self.above, by)
    }

    /// The same for vertices, given in the space of the node before and after.
    pub fn vertices(&self, corners: impl Iterator<Item = (V3, V3)>, by: V3) -> Worst {
        let same = self.from == self.to && by == [0.0; 3];
        let mut above = self.above;
        if self.from != self.to {
            add_doubt(&mut above, self.from, self.to);
        }
        corners.fold(Worst::none(by), |worst, (was, is)| {
            if same && was == is {
                return worst;
            }
            let (was, is) = (was.map(|v| v as f32), is.map(|v| v as f32));
            let seen = |i: usize| {
                // Blender multiplies matrices in pairs and points with one rounding.
                let order = match ORDERS.get(i) {
                    Some(Order::Steps) => Order::Steps,
                    _ => Order::Once,
                };
                let (from, to) = (&self.from.0[i], &self.to.0[i]);
                (from.point(was, order), to.point(is, order))
            };
            worst.or(farthest(seen, &above, by))
        })
    }
}

fn farthest(
    seen: impl Fn(usize) -> ([Spot; 3], [Spot; 3]),
    above: &[V3; READERS],
    by: V3,
) -> Worst {
    let mut worst = Worst::none(by);
    for (i, above) in above.iter().enumerate() {
        let (from, to) = seen(i);
        let step = [0, 1, 2].map(|i| f64::from(to[i].at) - f64::from(from[i].at));
        let off = length([0, 1, 2].map(|i| {
            let doubt = from[i].doubt.max(to[i].doubt).max(above[i]);
            (step[i] - by[i]).abs() + doubt
        }));
        // A reader that overflows counts as the worst.
        worst = worst.or(Worst {
            off: if off.is_nan() { f64::INFINITY } else { off },
            step,
            as_written: i == AS_WRITTEN,
        });
    }
    worst
}
