//! The numbers of a statement that a person can change, with the names that the language gives them.

use super::steps::is_by_axis;
use super::{number, Number};
use crate::arguments::{limits_of, Limits};
use crate::operations::{self, names_of};
use crate::syntax::tree::{Call, Expr, ExprKind, Parameter, Script, Span, Statement, StatementKind};

pub(super) fn numbers_of(script: &Script, statement: &Statement) -> Vec<Number> {
    let mut finder = Finder { script, before: statement.span.start, local: Vec::new(), found: Vec::new() };
    if let StatementKind::Assign { value, .. } | StatementKind::Expression(value) = &statement.kind {
        finder.value(value, &Taker::default());
    }
    finder.found
}

const AXES: &[&str] = &["x", "y", "z"];
const CHANNELS: &[&str] = &["red: 0..1", "green: 0..1", "blue: 0..1", "alpha: 0..1"];

struct Finder<'a> {
    script: &'a Script,
    /// Where the statement starts: what comes later gives it nothing.
    before: usize,
    /// The names of `for`, which hide the ones of the script
    local: Vec<&'a str>,
    found: Vec<Number>,
}

/// The operation that takes a value, and what its row says about the argument.
#[derive(Default)]
struct Taker {
    operation: String,
    argument: String,
    limits: Limits,
}

impl<'a> Finder<'a> {
    fn value(&mut self, value: &'a Expr, taker: &Taker) {
        if let Some(number) = number(value) {
            return self.add(value.span, number, None, taker);
        }
        match &value.kind {
            ExprKind::Name(name) => {
                if let Some((span, number)) = self.variable(name) {
                    self.add(span, number, Some(name.clone()), taker);
                }
            }
            ExprKind::List(items) => {
                let is_point = !taker.operation.is_empty() && items.len() == 3 && !items.iter().any(|item| matches!(item.kind, ExprKind::List(_)));
                let (names, limits) = match taker.limits.is_color {
                    true => (CHANNELS, taker.limits),
                    false => (if is_point { AXES } else { &[] }, Limits::default()),
                };
                // `move((1, 2, 3))` is `move(1, 2, 3)`.
                let of = if is_by_axis(&taker.operation) { "" } else { &taker.argument };
                for (item, name) in items.iter().zip(names.iter().copied().chain(std::iter::repeat(""))) {
                    let argument = format!("{of} {}", names_of(name).next().unwrap_or_default()).trim().to_string();
                    self.value(item, &Taker { operation: taker.operation.clone(), argument, limits });
                }
            }
            ExprKind::Call(call) => self.call(call, false),
            ExprKind::Pipe { input, operations } => {
                self.value(input, taker);
                operations.iter().for_each(|step| self.call(step, true));
            }
            ExprKind::Conditional { branches, otherwise } => {
                branches.iter().for_each(|branch| self.value(&branch.value, taker));
                self.value(otherwise, taker);
            }
            ExprKind::Element { value, .. } => self.value(value, taker),
            ExprKind::Comprehension { item, clauses } => {
                let known = self.local.len();
                self.local.extend(clauses.iter().flat_map(|clause| &clause.names).map(String::as_str));
                self.value(item, taker);
                // They go to the item, and not to the operation around it.
                clauses.iter().for_each(|clause| self.value(&clause.values, &Taker::default()));
                self.local.truncate(known);
            }
            // The number of `a * 2` does not say what it does to the part.
            _ => {}
        }
    }

    fn call(&mut self, call: &'a Call, is_step: bool) {
        let first = call.arguments.iter().find(|argument| argument.name.is_none());
        let starts_with_number = first.is_some_and(|argument| number(&argument.value).is_some());
        // The `def` of a script counts, also when an operation has its name.
        let definition = self.definition(&call.name);
        let operation = operations::find(&call.name).filter(|_| definition.is_none());
        let row = operation.and_then(|operation| if is_step { operation.step.as_ref() } else { operation.call.as_ref() });
        let mut places = match row {
            _ if is_step && is_by_axis(&call.name) => AXES.to_vec(),
            _ if is_step && call.name == "color" => match starts_with_number {
                true => CHANNELS.to_vec(),
                false => vec!["color: color"],
            },
            // Its arguments have no names.
            _ if call.name == "range" => vec![": whole"; 3],
            Some(row) => row.usual_places(starts_with_number).to_vec(),
            None if operation.is_some() => Vec::new(),
            None => definition.into_iter().flatten().skip(usize::from(is_step)).map(|parameter| parameter.name.as_str()).collect(),
        }
        .into_iter();
        for argument in &call.arguments {
            // The text of the argument in the row, with its names and its kind.
            let described = match &argument.name {
                None => places.next().unwrap_or_default(),
                Some(name) => {
                    let arguments = row.map_or(&[][..], |row| row.arguments);
                    arguments.iter().copied().find(|argument| names_of(argument).any(|known| known == name)).unwrap_or(name)
                }
            };
            let name = argument.name.as_deref().or(names_of(described).next()).unwrap_or_default();
            let limits = if operation.is_some() { limits_of(described) } else { Limits::default() };
            self.value(&argument.value, &Taker { operation: call.name.clone(), argument: name.to_string(), limits });
        }
    }

    /// The values that a `def` of the script takes. A step gives it the first one.
    fn definition(&self, called: &str) -> Option<&'a [Parameter]> {
        self.script.statements.iter().rev().find_map(|statement| match &statement.kind {
            StatementKind::Macro { name, parameters, .. } if name == called => Some(parameters.as_slice()),
            _ => None,
        })
    }

    /// Where the script writes the number of a variable that the statement reads.
    fn variable(&self, name: &str) -> Option<(Span, f64)> {
        if self.local.contains(&name) {
            return None;
        }
        let before = self.script.statements.iter().filter(|statement| statement.span.start < self.before);
        let value = before.rev().find_map(|statement| match &statement.kind {
            StatementKind::Assign { name: assigned, value } if assigned == name => Some(value),
            _ => None,
        })?;
        Some((value.span, number(value)?))
    }

    /// A variable has the name of the first argument that takes it, and the limits of all of them.
    fn add(&mut self, span: Span, value: f64, variable: Option<String>, taker: &Taker) {
        let Taker { operation, argument, limits: Limits { whole, min, max, .. } } = taker;
        if let Some(known) = self.found.iter_mut().find(|number| number.span == span) {
            known.whole |= whole;
            known.min = [known.min, *min].into_iter().flatten().reduce(f64::max);
            known.max = [known.max, *max].into_iter().flatten().reduce(f64::min);
            return;
        }
        let (operation, argument) = (operation.clone(), argument.clone());
        self.found.push(Number { operation, argument, value, variable, whole: *whole, min: *min, max: *max, span });
    }
}
