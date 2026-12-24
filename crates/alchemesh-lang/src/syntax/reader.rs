//! From symbols to a tree.
//!
//! One function per level of the grammar, from the loosest to the tightest:
//! `conditional`, `or`, `and`, `not`, `comparison`, `pipe`, `sum`, `product`, `unary`, `power`,
//! `element`, `atom`.
//!
//! Every word of the language can also be the name of a variable or of a part, as in
//! `for = box(1, 1, 1)`. A word is therefore read by its place, and is a name wherever a value goes.

use super::tree::{
    Argument, Arithmetic, Branch, Call, Clause, Comparison, Element, Expr, ExprKind, Parameter, Script, Statement,
    StatementKind,
};
use crate::lexer::Tok;
use crate::pipe_expr;
use std::collections::{HashSet, VecDeque};

/// How deep the evaluator and this reader go into nested expressions.
pub(crate) const MAX_PARSE_DEPTH: usize = limit!(parse_depth);

type Symbol = (Tok, usize);
type Read<T> = Result<T, String>;

pub(crate) fn read_symbols(symbols: &[Symbol]) -> Read<Script> {
    let mut reader = Reader {
        symbols,
        at: 0,
        depth: 0,
        bodies: Vec::new(),
        waiting: VecDeque::new(),
        breaks: Vec::new(),
        not_is_a_name: false,
        not_was_unclear: false,
    };
    let statements = reader.statements()?;
    let lambda_bodies = reader.bodies.into_iter().flatten().collect();
    Ok(Script { statements, lambda_bodies })
}

pub(crate) fn nesting_error(line: usize) -> String {
    // A bracket or call enters two parser levels (pipe, then unary), and the
    // statement itself takes the first two.
    format!(
        "line {line}: expression nesting exceeds limit ({MAX_PARSE_DEPTH} parser levels). \
         Brackets and calls use two levels each, so they can nest about {} deep; break nested expressions into named _tmp variables",
        MAX_PARSE_DEPTH / 2 - 1
    )
}

struct Reader<'a> {
    /// Ends with `Tok::Eof`, and `at` never passes it.
    symbols: &'a [Symbol],
    at: usize,
    depth: usize,
    /// The body of each lambda, `None` while it waits.
    bodies: Vec<Option<Expr>>,
    /// Lambdas whose body was not read yet: the index, where the body starts and where it ends.
    waiting: VecDeque<(usize, usize, usize)>,
    /// The answers of [`Reader::next_break`], empty until something asks.
    breaks: Vec<usize>,
    /// How to read a `not` that could be the operator or a name, and whether there was one.
    not_is_a_name: bool,
    not_was_unclear: bool,
}

/// Whether a value can start with this symbol.
fn starts_value(symbol: &Tok) -> bool {
    matches!(symbol, Tok::Ident(_) | Tok::Num(_) | Tok::Str(_) | Tok::LParen | Tok::LBracket | Tok::Minus | Tok::Plus)
}

/// The words that go between values. Any of them can also be a name.
fn is_word(name: &str) -> bool {
    matches!(name, "and" | "or" | "not" | "if" | "else" | "for" | "in")
}

/// Whether this symbol is a value that cannot continue the one before it.
fn is_lone_value(symbol: &Tok) -> bool {
    match symbol {
        Tok::Num(_) | Tok::Str(_) => true,
        Tok::Ident(name) => !is_word(name),
        _ => false,
    }
}

/// Whether this symbol can come right after a complete expression.
fn ends_expression(symbol: &Tok) -> bool {
    match symbol {
        Tok::Comma | Tok::Colon | Tok::RParen | Tok::RBracket | Tok::Newline | Tok::Eof => true,
        Tok::Ident(word) => word == "for",
        _ => false,
    }
}

fn comparison_sign(symbol: &Tok) -> Option<Comparison> {
    Some(match symbol {
        Tok::EqEq => Comparison::Equal,
        Tok::BangEq => Comparison::NotEqual,
        Tok::Lt => Comparison::Less,
        Tok::Le => Comparison::LessOrEqual,
        Tok::Gt => Comparison::Greater,
        Tok::Ge => Comparison::GreaterOrEqual,
        _ => return None,
    })
}

impl Reader<'_> {
    fn peek(&self) -> &Tok {
        &self.symbols[self.at].0
    }

    fn peek_after(&self, count: usize) -> &Tok {
        self.symbols.get(self.at + count).map_or(&Tok::Eof, |(symbol, _)| symbol)
    }

    fn line(&self) -> usize {
        self.symbols[self.at].1
    }

    fn advance(&mut self) {
        if self.at + 1 < self.symbols.len() {
            self.at += 1;
        }
    }

    fn at_word(&self, word: &str) -> bool {
        matches!(self.peek(), Tok::Ident(name) if name == word)
    }

    /// Moves past `symbol` if it is the next one.
    fn accept(&mut self, symbol: &Tok) -> bool {
        let found = self.peek() == symbol;
        if found {
            self.advance();
        }
        found
    }

    fn accept_word(&mut self, word: &str) -> bool {
        let found = self.at_word(word);
        if found {
            self.advance();
        }
        found
    }

    fn accept_name(&mut self) -> Option<String> {
        let Tok::Ident(name) = self.peek() else { return None };
        let name = name.clone();
        self.advance();
        Some(name)
    }

    fn expect(&mut self, symbol: &Tok) -> Read<()> {
        if self.accept(symbol) {
            return Ok(());
        }
        Err(format!("line {}: expected {}, got {}", self.line(), symbol.describe(), self.peek().describe()))
    }

    fn unexpected(&self, place: &str) -> String {
        format!("line {}: unexpected {} {place}", self.line(), self.peek().describe())
    }

    /// The word at `position` is where a value should be.
    fn no_value_before(&self, position: usize) -> String {
        let (symbol, line) = &self.symbols[position];
        format!("line {line}: unknown {}", symbol.describe())
    }

    /// Runs `read` one level deeper. Every cycle between the functions of this file passes here, and
    /// this is what keeps the stack small.
    fn nested<T>(&mut self, read: impl FnOnce(&mut Self) -> Read<T>) -> Read<T> {
        self.depth += 1;
        let result = if self.depth > MAX_PARSE_DEPTH { Err(nesting_error(self.line())) } else { read(self) };
        self.depth -= 1;
        result
    }

    // ---------------------------------------------------------------------------------------
    // Statements
    // ---------------------------------------------------------------------------------------

    fn statements(&mut self) -> Read<Vec<Statement>> {
        let mut statements = Vec::new();
        loop {
            while self.accept(&Tok::Newline) {}
            if matches!(self.peek(), Tok::Eof) {
                return Ok(statements);
            }
            statements.push(self.statement()?);
        }
    }

    /// The evaluator knows whether something is called `not`, and this reader does not. Reads with
    /// `not` as the operator, and when that is a mistake, as a name. If both are, the mistake that
    /// comes last in the script is the one that matters.
    fn statement(&mut self) -> Read<Statement> {
        let (start, bodies) = (self.at, self.bodies.len());
        self.not_was_unclear = false;
        let first = self.statement_one_way();
        if first.is_ok() || !self.not_was_unclear {
            return first;
        }
        let reached = self.at;
        self.at = start;
        self.bodies.truncate(bodies);
        self.waiting.clear();
        self.not_is_a_name = true;
        let second = self.statement_one_way();
        self.not_is_a_name = false;
        if second.is_err() && self.at <= reached {
            return first;
        }
        second
    }

    fn statement_one_way(&mut self) -> Read<Statement> {
        let line = self.line();
        let kind = self.statement_kind()?;
        if !matches!(self.peek(), Tok::Newline | Tok::Eof) {
            return Err(self.unexpected("after end of statement (one statement per line, or separate with ';')"));
        }
        self.lambda_bodies()?;
        Ok(Statement { line, kind })
    }

    fn statement_kind(&mut self) -> Read<StatementKind> {
        let assigns = matches!(self.peek_after(1), Tok::Eq);
        if let (Tok::Ident(word), false) = (self.peek(), assigns) {
            match word.as_str() {
                "def" => return self.macro_definition(),
                "assert" => return self.assertion(),
                "for" if matches!((self.peek_after(1), self.peek_after(2)), (Tok::Ident(_), Tok::Ident(word)) if word == "in") => {
                    return Err(pipe_expr::statement_for_error(self.line()));
                }
                _ => {}
            }
        }
        if assigns {
            if let Some(name) = self.accept_name() {
                self.advance();
                return Ok(StatementKind::Assign { name, value: self.conditional()? });
            }
        }
        Ok(StatementKind::Expression(self.conditional()?))
    }

    fn assertion(&mut self) -> Read<StatementKind> {
        self.advance();
        let condition = self.conditional()?;
        let message = if self.accept(&Tok::Comma) { Some(self.conditional()?) } else { None };
        Ok(StatementKind::Assert { condition, message })
    }

    fn macro_definition(&mut self) -> Read<StatementKind> {
        let line = self.line();
        self.advance();
        let Some(name) = self.accept_name() else {
            return Err(format!("line {line}: expected macro name after 'def', got {}", self.peek().describe()));
        };
        self.expect(&Tok::LParen)?;
        let parameters = self.parameters(&name)?;
        self.expect(&Tok::RParen)?;
        self.expect(&Tok::Eq)?;
        if matches!(self.peek(), Tok::Newline | Tok::Eof) {
            return Err(format!("line {line}: macro '{name}' requires a body expression after '='"));
        }
        self.check_macro_brackets(&name, line)?;
        let body = self.conditional()?;
        if !matches!(self.peek(), Tok::Newline | Tok::Eof) {
            return Err(self.unexpected(&format!("in body of macro '{name}'")));
        }
        Ok(StatementKind::Macro { name, parameters, body })
    }

    fn parameters(&mut self, macro_name: &str) -> Read<Vec<Parameter>> {
        let mut parameters: Vec<Parameter> = Vec::new();
        while !matches!(self.peek(), Tok::RParen | Tok::Eof) {
            let line = self.line();
            let Some(name) = self.accept_name() else {
                let found = self.peek().describe();
                return Err(format!("line {line}: expected parameter name in macro '{macro_name}', got {found}"));
            };
            if parameters.iter().any(|other| other.name == name) {
                return Err(format!("line {line}: duplicate parameter '{name}' in macro '{macro_name}'"));
            }
            let default = if self.accept(&Tok::Eq) {
                if matches!(self.peek(), Tok::Comma | Tok::RParen | Tok::Eof) {
                    return Err(format!(
                        "line {line}: missing default expression for parameter '{name}' in macro '{macro_name}'"
                    ));
                }
                let value = self.conditional()?;
                if !matches!(self.peek(), Tok::Comma | Tok::RParen | Tok::Eof) {
                    return Err(self.unexpected(&format!("in default value for parameter '{name}'")));
                }
                Some(value)
            } else {
                None
            };
            if default.is_none() && parameters.last().is_some_and(|last| last.default.is_some()) {
                return Err(format!(
                    "line {line}: non-default parameter '{name}' follows default parameter in macro '{macro_name}'"
                ));
            }
            parameters.push(Parameter { line, name, default });
            if !self.accept(&Tok::Comma) {
                break;
            }
        }
        Ok(parameters)
    }

    /// A bracket left open in a macro would take the lines below it into the body, and the error of
    /// one of those lines would hide the real one.
    fn check_macro_brackets(&self, name: &str, line: usize) -> Read<()> {
        let (mut round, mut square) = (0usize, 0usize);
        for (symbol, line) in &self.symbols[self.at..] {
            let open = match symbol {
                Tok::LParen | Tok::RParen => &mut round,
                Tok::LBracket | Tok::RBracket => &mut square,
                Tok::Newline => break,
                _ => continue,
            };
            if matches!(symbol, Tok::LParen | Tok::LBracket) {
                *open += 1;
            } else if *open == 0 {
                return Err(format!("line {line}: unmatched {} in macro '{name}'", symbol.describe()));
            } else {
                *open -= 1;
            }
        }
        if round + square > 0 {
            return Err(format!("line {line}: unclosed delimiter in macro '{name}'"));
        }
        Ok(())
    }

    // ---------------------------------------------------------------------------------------
    // Conditions
    // ---------------------------------------------------------------------------------------

    /// `value if condition else value if condition else otherwise`
    fn conditional(&mut self) -> Read<Expr> {
        let line = self.line();
        let mut branches = Vec::new();
        loop {
            let start = self.at;
            let first = branches.is_empty();
            let read = |reader: &mut Self| if first { reader.or() } else { reader.maybe_skipped(Self::or) };
            let value = read(self)?;
            let choice = if self.at_word("if") { self.if_and_else(self.at) } else { None };
            let Some((if_at, else_at)) = choice else {
                self.check_end_of_value(start)?;
                if first {
                    return Ok(value);
                }
                return Ok(Expr { line, kind: ExprKind::Conditional { branches, otherwise: Box::new(value) } });
            };
            self.at = if_at + 1;
            let condition = if self.at == else_at { None } else { Some(read(self)?) };
            if self.at < else_at {
                return Err(format!("line {}: expected 'else' after conditional expression", self.line()));
            }
            let Some(condition) = condition.filter(|_| self.at == else_at) else {
                return Err(self.no_value_before(else_at));
            };
            branches.push(Branch { value, condition });
            self.advance();
        }
    }

    /// When something is left between a value and the `if` of its conditional, or the value took the
    /// `if` for a name, say so. Whoever asked for the value reports what is left in any other case.
    fn check_end_of_value(&self, start: usize) -> Read<()> {
        if ends_expression(self.peek()) {
            return Ok(());
        }
        match self.if_and_else(start) {
            Some((if_at, _)) if self.at < if_at => Err(format!("line {}: unexpected token before 'if'", self.line())),
            Some((if_at, _)) if self.at > if_at => Err(self.no_value_before(if_at)),
            _ => Ok(()),
        }
    }

    /// Where the first `if` of the expression at `from` is, and the `else` that belongs to it.
    fn if_and_else(&self, from: usize) -> Option<(usize, usize)> {
        let mut depth = 0usize;
        let mut if_at = None;
        for (position, (symbol, _)) in self.symbols.iter().enumerate().skip(from) {
            match symbol {
                Tok::LParen | Tok::LBracket => depth += 1,
                Tok::RParen | Tok::RBracket if depth > 0 => depth -= 1,
                _ if depth > 0 => {}
                Tok::Ident(word) if word == "if" => if_at = if_at.or(Some(position)),
                Tok::Ident(word) if word == "else" => return Some((if_at?, position)),
                symbol if ends_expression(symbol) => return None,
                _ => {}
            }
        }
        None
    }

    /// Reads what the evaluator does not always calculate. A bracket that is wrong there is reported
    /// where it opens, and not where the script ends.
    fn maybe_skipped(&mut self, read: fn(&mut Self) -> Read<Expr>) -> Read<Expr> {
        let start = self.at;
        read(self).map_err(|error| self.bracket_error(start).unwrap_or(error))
    }

    /// The first bracket after `from` that never closes, or that the other kind closes.
    fn bracket_error(&self, from: usize) -> Option<String> {
        let mut open: Vec<&Symbol> = Vec::new();
        for symbol in &self.symbols[from..] {
            match &symbol.0 {
                Tok::LParen | Tok::LBracket => open.push(symbol),
                close @ (Tok::RParen | Tok::RBracket) => {
                    let (opened, _) = open.pop()?;
                    if matches!(opened, Tok::LParen) != matches!(close, Tok::RParen) {
                        return Some(format!("line {}: {} is closed by {}", symbol.1, opened.describe(), close.describe()));
                    }
                }
                Tok::Comma | Tok::Colon | Tok::Newline if open.is_empty() => return None,
                _ => {}
            }
        }
        open.last().map(|(bracket, line)| format!("line {line}: {} is never closed", bracket.describe()))
    }

    fn or(&mut self) -> Read<Expr> {
        self.joined("or", Self::and, ExprKind::Or)
    }

    fn and(&mut self) -> Read<Expr> {
        self.joined("and", Self::not, ExprKind::And)
    }

    fn joined(&mut self, word: &str, read: fn(&mut Self) -> Read<Expr>, kind: fn(Vec<Expr>) -> ExprKind) -> Read<Expr> {
        let line = self.line();
        let first = read(self)?;
        if !self.at_word(word) {
            return Ok(first);
        }
        let mut values = vec![first];
        while self.accept_word(word) {
            values.push(self.maybe_skipped(read)?);
        }
        Ok(Expr { line, kind: kind(values) })
    }

    fn not(&mut self) -> Read<Expr> {
        let line = self.line();
        let mut count = 0usize;
        while self.at_not_operator() {
            self.advance();
            count += 1;
        }
        let mut value = self.comparison()?;
        // A pair of `not` only turns the value into true or false, however many pairs there are.
        for _ in 0..count.min(2 - count % 2) {
            value = Expr { line, kind: ExprKind::Not(Box::new(value)) };
        }
        Ok(value)
    }

    /// `not(x)` is a call, and before anything that starts no value `not` is a name. In any other
    /// place it depends on the scene. See [`Reader::statement`].
    fn at_not_operator(&mut self) -> bool {
        let next = self.peek_after(1);
        if !self.at_word("not") || !starts_value(next) || matches!(next, Tok::LParen) {
            return false;
        }
        self.not_was_unclear = true;
        !self.not_is_a_name
    }

    // ---------------------------------------------------------------------------------------
    // Values
    // ---------------------------------------------------------------------------------------

    fn comparison(&mut self) -> Read<Expr> {
        let line = self.line();
        self.nested(|reader| {
            let left = reader.pipe()?;
            let Some(sign) = comparison_sign(reader.peek()) else {
                return Ok(left);
            };
            reader.advance();
            let right = reader.nested(Self::pipe)?;
            Ok(Expr { line, kind: ExprKind::Comparison { left: Box::new(left), sign, right: Box::new(right) } })
        })
    }

    fn pipe(&mut self) -> Read<Expr> {
        let line = self.line();
        let input = self.sum()?;
        let mut operations = Vec::new();
        while self.accept(&Tok::Pipe) {
            let line = self.line();
            let Some(name) = self.accept_name() else {
                return Err(format!("line {line}: expected op name after '|', got {}", self.peek().describe()));
            };
            operations.push(self.call(line, name)?);
        }
        if operations.is_empty() {
            return Ok(input);
        }
        Ok(Expr { line, kind: ExprKind::Pipe { input: Box::new(input), operations } })
    }

    fn sum(&mut self) -> Read<Expr> {
        self.arithmetic(Self::product, |symbol| match symbol {
            Tok::Plus => Some(Arithmetic::Add),
            Tok::Minus => Some(Arithmetic::Subtract),
            _ => None,
        })
    }

    fn product(&mut self) -> Read<Expr> {
        self.arithmetic(Self::unary, |symbol| match symbol {
            Tok::Star => Some(Arithmetic::Multiply),
            Tok::Slash => Some(Arithmetic::Divide),
            Tok::SlashSlash => Some(Arithmetic::FloorDivide),
            Tok::Percent => Some(Arithmetic::Remainder),
            _ => None,
        })
    }

    fn arithmetic(&mut self, read: fn(&mut Self) -> Read<Expr>, sign: fn(&Tok) -> Option<Arithmetic>) -> Read<Expr> {
        let line = self.line();
        let first = read(self)?;
        let mut rest = Vec::new();
        while let Some(sign) = sign(self.peek()) {
            self.advance();
            rest.push((sign, read(self)?));
        }
        if rest.is_empty() {
            return Ok(first);
        }
        Ok(Expr { line, kind: ExprKind::Arithmetic { first: Box::new(first), rest } })
    }

    fn unary(&mut self) -> Read<Expr> {
        let line = self.line();
        self.nested(|reader| {
            if reader.accept(&Tok::Minus) {
                return Ok(Expr { line, kind: ExprKind::Negative(Box::new(reader.unary()?)) });
            }
            if reader.accept(&Tok::Plus) {
                return reader.unary();
            }
            reader.power()
        })
    }

    fn power(&mut self) -> Read<Expr> {
        let line = self.line();
        let base = self.element()?;
        if !self.accept(&Tok::StarStar) {
            return Ok(base);
        }
        let exponent = self.unary()?;
        Ok(Expr { line, kind: ExprKind::Power { base: Box::new(base), exponent: Box::new(exponent) } })
    }

    fn element(&mut self) -> Read<Expr> {
        let line = self.line();
        let value = self.atom()?;
        let mut steps = Vec::new();
        while matches!(self.peek(), Tok::LBracket) {
            let line = self.line();
            self.advance();
            let first = self.bound()?;
            let step = if self.accept(&Tok::Colon) {
                let stop = self.bound()?;
                let step = if self.accept(&Tok::Colon) { self.bound()? } else { None };
                self.expect(&Tok::RBracket)?;
                Element::Slice { start: first, stop, step }
            } else {
                self.expect(&Tok::RBracket)?;
                Element::Index(first.ok_or_else(|| format!("line {line}: missing list index"))?)
            };
            steps.push(step);
        }
        if steps.is_empty() {
            return Ok(value);
        }
        Ok(Expr { line, kind: ExprKind::Element { value: Box::new(value), steps } })
    }

    fn bound(&mut self) -> Read<Option<Expr>> {
        if matches!(self.peek(), Tok::Colon | Tok::RBracket) {
            return Ok(None);
        }
        self.conditional().map(Some)
    }

    fn atom(&mut self) -> Read<Expr> {
        let line = self.line();
        let kind = match self.peek().clone() {
            Tok::Num(value) => ExprKind::Number(value),
            Tok::Str(text) => ExprKind::Text(text),
            Tok::LParen => return self.round_brackets(),
            Tok::LBracket => return self.square_brackets(),
            Tok::Ident(name) => return self.name(name),
            other => return Err(format!("line {line}: unexpected {}", other.describe())),
        };
        self.advance();
        Ok(Expr { line, kind })
    }

    fn name(&mut self, name: String) -> Read<Expr> {
        let (line, start) = (self.line(), self.at);
        self.advance();
        let kind = match self.peek() {
            Tok::Arrow => {
                self.advance();
                return Ok(self.lambda(line, vec![name]));
            }
            Tok::LParen => ExprKind::Call(self.call(line, name)?),
            // In `1 + if a else b` the value after `+` is missing, and `if` is no name.
            next if is_word(&name) && is_lone_value(next) => return Err(self.no_value_before(start)),
            _ => ExprKind::Name(name),
        };
        Ok(Expr { line, kind })
    }

    /// The arguments of a call, whose name was just read.
    fn call(&mut self, line: usize, name: String) -> Read<Call> {
        self.expect(&Tok::LParen)?;
        let mut arguments = Vec::new();
        let mut names = HashSet::new();
        while !matches!(self.peek(), Tok::RParen | Tok::Eof) {
            let line = self.line();
            let named = matches!(self.peek_after(1), Tok::Eq);
            let name = if named { self.accept_name() } else { None };
            if let Some(name) = &name {
                if !names.insert(name.clone()) {
                    return Err(format!("line {line}: duplicate keyword argument '{name}'"));
                }
                self.advance();
            }
            arguments.push(Argument { name, value: self.conditional()? });
            if !self.accept(&Tok::Comma) {
                break;
            }
        }
        self.expect(&Tok::RParen)?;
        Ok(Call { line, name, arguments })
    }

    /// `()`, `(value)`, `(a, b)` or `(x, y) -> body`
    fn round_brackets(&mut self) -> Read<Expr> {
        let line = self.line();
        self.advance();
        if let Some((parameters, body)) = self.lambda_parameters() {
            self.at = body;
            return Ok(self.lambda(line, parameters));
        }
        if self.accept(&Tok::RParen) {
            return Ok(Expr { line, kind: ExprKind::List(Vec::new()) });
        }
        let first = self.conditional()?;
        if !matches!(self.peek(), Tok::Comma) {
            self.expect(&Tok::RParen)?;
            return Ok(first);
        }
        let mut items = vec![first];
        while self.accept(&Tok::Comma) && !matches!(self.peek(), Tok::RParen) {
            items.push(self.conditional()?);
        }
        self.expect(&Tok::RParen)?;
        Ok(Expr { line, kind: ExprKind::List(items) })
    }

    /// `[a, b]` or `[item for x in xs]`
    fn square_brackets(&mut self) -> Read<Expr> {
        let line = self.line();
        self.advance();
        if self.at_word("for") {
            return Err(format!("line {line}: list comprehension: missing expression before 'for'"));
        }
        let start = self.at;
        let mut items = Vec::new();
        while !matches!(self.peek(), Tok::RBracket | Tok::Eof) {
            let item = self.conditional()?;
            if items.is_empty() && !matches!(self.peek(), Tok::Comma | Tok::RBracket) {
                if self.at_word("for") {
                    return self.comprehension(line, item);
                }
                if self.has_loop(start) {
                    return Err(self.unexpected("before 'for' in list comprehension"));
                }
            }
            items.push(item);
            if !self.accept(&Tok::Comma) {
                break;
            }
        }
        self.expect(&Tok::RBracket)?;
        Ok(Expr { line, kind: ExprKind::List(items) })
    }

    /// Whether the first item of the list at `from` is followed by `for`.
    fn has_loop(&self, from: usize) -> bool {
        let mut depth = 0usize;
        for (symbol, _) in &self.symbols[from..] {
            match symbol {
                Tok::LParen | Tok::LBracket => depth += 1,
                Tok::RParen | Tok::RBracket if depth > 0 => depth -= 1,
                _ if depth > 0 => {}
                Tok::Comma | Tok::RParen | Tok::RBracket => return false,
                Tok::Ident(word) if word == "for" => return true,
                _ => {}
            }
        }
        false
    }

    fn comprehension(&mut self, line: usize, item: Expr) -> Read<Expr> {
        let context = format!("line {line}: list comprehension");
        let mut clauses = Vec::new();
        while self.accept_word("for") {
            let (names, unpack) = self.loop_names(&context)?;
            if !self.accept_word("in") {
                let found = self.peek().describe();
                return Err(format!("{context}: expected 'in' after '{}', got {found}", names.join(", ")));
            }
            if matches!(self.peek(), Tok::RBracket) || self.at_word("for") {
                return Err(format!("{context}: missing iterable expression after 'in'"));
            }
            // Nothing can be added to a `range(...)` here.
            let is_range = self.at_word("range") && matches!(self.peek_after(1), Tok::LParen);
            let values = if is_range { self.atom()? } else { self.conditional()? };
            if matches!(self.peek(), Tok::Eof) {
                return Err(format!("{context}: missing closing ']' in list comprehension"));
            }
            if !matches!(self.peek(), Tok::RBracket) && !self.at_word("for") {
                return Err(self.unexpected("in list comprehension iterable"));
            }
            clauses.push(Clause { names, unpack, values });
        }
        self.expect(&Tok::RBracket)?;
        Ok(Expr { line, kind: ExprKind::Comprehension { item: Box::new(item), clauses } })
    }

    /// `x`, `x, z`, `(x, z)` or `(x,)`, and whether there was a comma, which unpacks each value.
    fn loop_names(&mut self, context: &str) -> Read<(Vec<String>, bool)> {
        let round = self.accept(&Tok::LParen);
        let mut names: Vec<String> = Vec::new();
        let mut unpack = false;
        loop {
            let reserved = ["for", "in", "def"].iter().any(|word| self.at_word(word));
            let Some(name) = (if reserved { None } else { self.accept_name() }) else {
                let after = match (names.is_empty(), round) {
                    (true, false) => "'for'",
                    (true, true) => "'('",
                    (false, _) => "','",
                };
                let found = self.peek().describe();
                return Err(format!("{context}: expected loop variable name after {after}, got {found}"));
            };
            if names.contains(&name) {
                return Err(format!("{context}: loop variable '{name}' is named twice"));
            }
            names.push(name);
            if !self.accept(&Tok::Comma) {
                break;
            }
            unpack = true;
            if round && matches!(self.peek(), Tok::RParen) {
                break;
            }
        }
        if round {
            self.expect(&Tok::RParen)?;
        }
        Ok((names, unpack))
    }

    // ---------------------------------------------------------------------------------------
    // Lambdas
    // ---------------------------------------------------------------------------------------

    /// After `(`, the names of `x, y) ->` and where the body starts.
    fn lambda_parameters(&self) -> Option<(Vec<String>, usize)> {
        let mut parameters = Vec::new();
        let mut symbols = self.symbols.iter().enumerate().skip(self.at).map(|(position, (symbol, _))| (position, symbol));
        loop {
            match symbols.next()?.1 {
                Tok::RParen => break,
                Tok::Ident(name) => parameters.push(name.clone()),
                _ => return None,
            }
            match symbols.next()?.1 {
                Tok::RParen => break,
                Tok::Comma => {}
                _ => return None,
            }
        }
        let (arrow_at, arrow) = symbols.next()?;
        matches!(arrow, Tok::Arrow).then_some((parameters, arrow_at + 1))
    }

    /// Moves past the body of a lambda. The evaluator calculates it later, from a level that has
    /// nothing to do with this one, so the body waits until the statement ends and starts from zero.
    fn lambda(&mut self, line: usize, parameters: Vec<String>) -> Expr {
        let start = self.at;
        let mut end = self.next_break(start);
        while matches!(self.symbols[end].0, Tok::Colon) {
            end = self.next_break(end + 1);
        }
        let body = self.bodies.len();
        self.bodies.push(None);
        self.waiting.push_back((body, start, end));
        self.at = end;
        Expr { line, kind: ExprKind::Lambda { parameters, body } }
    }

    fn lambda_bodies(&mut self) -> Read<()> {
        let next_statement = self.at;
        while let Some((body, start, end)) = self.waiting.pop_front() {
            self.at = start;
            let value = self.maybe_skipped(Self::conditional)?;
            if self.at != end {
                return Err(self.unexpected("in lambda body"));
            }
            self.bodies[body] = Some(value);
        }
        self.at = next_statement;
        Ok(())
    }

    /// The first comma, colon, `|`, end of line or closing bracket at or after `position`, outside the
    /// brackets that open after it. All of them are found in one pass, so a script full of lambdas
    /// inside lambdas is still read in a time that grows with its size.
    fn next_break(&mut self, position: usize) -> usize {
        if self.breaks.is_empty() {
            let last = self.symbols.len() - 1;
            self.breaks = vec![last; self.symbols.len()];
            let mut outer = Vec::new();
            let mut next = last;
            for (at, (symbol, _)) in self.symbols.iter().enumerate().rev() {
                match symbol {
                    Tok::RParen | Tok::RBracket => {
                        outer.push(next);
                        next = at;
                    }
                    Tok::Comma | Tok::Colon | Tok::Pipe | Tok::Newline | Tok::Eof => next = at,
                    Tok::LParen | Tok::LBracket => next = outer.pop().unwrap_or(last),
                    _ => {}
                }
                self.breaks[at] = next;
            }
        }
        self.breaks[position]
    }
}
