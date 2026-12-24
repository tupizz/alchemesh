//! The tree of a script. Every node keeps the line where it starts.
//!
//! What a script can repeat without limit, such as the terms of a sum or the operations after `|`,
//! is a list and not a nest. The depth of a tree is therefore the nesting of the script, which has a
//! limit, and no walk over a tree can run out of stack.

/// A script.
#[derive(Debug, Clone, PartialEq)]
pub struct Script {
    pub statements: Vec<Statement>,
    /// The body of each lambda. An [`ExprKind::Lambda`] holds the index of its own.
    pub lambda_bodies: Vec<Expr>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Statement {
    pub line: usize,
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
    /// `base ** exponent`
    Power { base: Box<Expr>, exponent: Box<Expr> },
    /// `first + b - c` or `first * b / c`, from left to right
    Arithmetic { first: Box<Expr>, rest: Vec<(Arithmetic, Expr)> },
    /// `input | op(...) | op(...)`
    Pipe { input: Box<Expr>, operations: Vec<Call> },
    /// `left < right`
    Comparison { left: Box<Expr>, sign: Comparison, right: Box<Expr> },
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
    pub name: String,
    pub arguments: Vec<Argument>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Argument {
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

#[derive(Debug, Clone, PartialEq)]
pub enum Element {
    Index(Expr),
    Slice { start: Option<Expr>, stop: Option<Expr>, step: Option<Expr> },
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
