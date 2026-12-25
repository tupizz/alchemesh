//! The tree of a script. Every node keeps the line where it starts and the bytes that it takes.
//!
//! What a script can repeat without limit, such as the terms of a sum or the operations after `|`,
//! is a list and not a nest. The depth of a tree is therefore the nesting of the script, which has a
//! limit, and no walk over a tree can run out of stack.

/// The bytes of the text that a node takes, from `start` up to `end`. Brackets around a value belong
/// to it: in `(a + b) * 2` the sum goes from one bracket to the other.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Span {
    pub start: usize,
    pub end: usize,
}

/// A script.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Script {
    /// The text that was read. Every [`Span`] of the tree is a place in it.
    pub source: Box<str>,
    pub statements: Vec<Statement>,
    /// The body of each lambda. An [`ExprKind::Lambda`] holds the index of its own.
    pub lambda_bodies: Vec<Expr>,
    /// Whether something is called `not`. The word is then a name in every statement, and no operator.
    pub not_is_a_name: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Statement {
    pub line: usize,
    pub span: Span,
    pub kind: StatementKind,
}

#[derive(Debug, Clone, PartialEq)]
pub enum StatementKind {
    /// `name = value`
    Assign { name: String, value: Expr },
    /// `def name(parameter, parameter=default) = body`
    Macro { name: String, parameters: Vec<Parameter>, body: Expr },
    /// `assert condition, "message"`
    Assert { condition: Expr, message: Option<Expr> },
    /// An expression on its own, such as `units("mm")`
    Expression(Expr),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Parameter {
    pub line: usize,
    pub name: String,
    pub default: Option<Expr>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Expr {
    pub line: usize,
    pub span: Span,
    pub kind: ExprKind,
}

#[derive(Debug, Clone, PartialEq)]
pub enum ExprKind {
    Number(f64),
    Text(String),
    /// A variable, a part, a constant or a selector: only the scene can tell.
    Name(String),
    /// `[a, b]`, and `(a, b)`, which means the same
    List(Vec<Expr>),
    /// `[item for x in xs for y in ys]`
    Comprehension { item: Box<Expr>, clauses: Vec<Clause> },
    Call(Call),
    /// `value[i][a:b]`
    Element { value: Box<Expr>, steps: Vec<Element> },
    /// `-value`
    Negative(Box<Expr>),
    /// `base ** exponent`, with the line of the sign
    Power { base: Box<Expr>, line: usize, exponent: Box<Expr> },
    /// `first + b - c` or `first * b / c`, from left to right
    Arithmetic { first: Box<Expr>, rest: Vec<Term> },
    /// `input | op(...) | op(...)`
    Pipe { input: Box<Expr>, operations: Vec<Call> },
    /// `left < right`, with the line of the sign
    Comparison { left: Box<Expr>, line: usize, sign: Comparison, right: Box<Expr> },
    Not(Box<Expr>),
    And(Vec<Expr>),
    Or(Vec<Expr>),
    /// `value if condition else value if condition else otherwise`
    Conditional { branches: Vec<Branch>, otherwise: Box<Expr> },
    /// `x -> body` or `(x, y) -> body`. The body is in [`Script::lambda_bodies`].
    Lambda { parameters: Vec<String>, body: usize },
}

/// `name(value, name=value)`
#[derive(Debug, Clone, PartialEq)]
pub struct Call {
    pub line: usize,
    /// From the name to the closing bracket
    pub span: Span,
    pub name: String,
    pub arguments: Vec<Argument>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Argument {
    /// The value, and the name before it when there is one
    pub span: Span,
    pub name: Option<String>,
    pub value: Expr,
}

/// `for a, b in values`
#[derive(Debug, Clone, PartialEq)]
pub struct Clause {
    pub names: Vec<String>,
    /// Whether each value is a list with one value per name, as in `for (x,) in points`
    pub unpack: bool,
    pub values: Expr,
}

/// `[index]` or `[start:stop:step]` after a value
#[derive(Debug, Clone, PartialEq)]
pub struct Element {
    pub line: usize,
    pub kind: ElementKind,
}

#[derive(Debug, Clone, PartialEq)]
pub enum ElementKind {
    Index(Expr),
    Slice { start: Option<Expr>, stop: Option<Expr>, step: Option<Expr> },
}

/// `+ value`, with the line of the sign
#[derive(Debug, Clone, PartialEq)]
pub struct Term {
    pub line: usize,
    pub sign: Arithmetic,
    pub value: Expr,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Branch {
    pub value: Expr,
    pub condition: Expr,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Arithmetic {
    Add,
    Subtract,
    Multiply,
    Divide,
    FloorDivide,
    Remainder,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Comparison {
    Equal,
    NotEqual,
    Less,
    LessOrEqual,
    Greater,
    GreaterOrEqual,
}

impl Comparison {
    pub fn symbol(self) -> &'static str {
        match self {
            Self::Equal => "==",
            Self::NotEqual => "!=",
            Self::Less => "<",
            Self::LessOrEqual => "<=",
            Self::Greater => ">",
            Self::GreaterOrEqual => ">=",
        }
    }
}

impl Expr {
    /// The name, when the value is only a name.
    pub(crate) fn as_name(&self) -> Option<&str> {
        match &self.kind {
            ExprKind::Name(name) => Some(name),
            _ => None,
        }
    }
}
