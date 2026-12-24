//! The symbols of an `Alchemesh-Pipe` script, each with its place in the text.

use crate::pipe_expr;

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Tok {
    Ident(String),
    Num(f64),
    Str(String),
    LParen,
    RParen,
    LBracket,
    RBracket,
    Comma,
    Colon,
    Eq,
    EqEq,
    BangEq,
    Lt,
    Le,
    Gt,
    Ge,
    Pipe,
    Plus,
    Minus,
    Arrow,
    Star,
    StarStar,
    Percent,
    Slash,
    SlashSlash,
    Newline,
    Eof,
}

impl Tok {
    /// Whether this symbol is this word.
    pub(crate) fn is(&self, word: &str) -> bool {
        matches!(self, Tok::Ident(name) if name == word)
    }

    pub(crate) fn describe(&self) -> String {
        match self {
            Tok::Ident(s) => format!("identifier '{s}'"),
            Tok::Num(v) => format!("number '{v}'"),
            Tok::Str(s) => format!("string \"{s}\""),
            Tok::LParen => "'('".into(),
            Tok::RParen => "')'".into(),
            Tok::LBracket => "'['".into(),
            Tok::RBracket => "']'".into(),
            Tok::Comma => "','".into(),
            Tok::Colon => "':'".into(),
            Tok::Eq => "'='".into(),
            Tok::EqEq => "'=='".into(),
            Tok::BangEq => "'!='".into(),
            Tok::Lt => "'<'".into(),
            Tok::Le => "'<='".into(),
            Tok::Gt => "'>'".into(),
            Tok::Ge => "'>='".into(),
            Tok::Pipe => "'|'".into(),
            Tok::Plus => "'+'".into(),
            Tok::Minus => "'-'".into(),
            Tok::Arrow => "'->'".into(),
            Tok::Star => "'*'".into(),
            Tok::StarStar => "'**'".into(),
            Tok::Percent => "'%'".into(),
            Tok::Slash => "'/'".into(),
            Tok::SlashSlash => "'//'".into(),
            Tok::Newline => "end of line".into(),
            Tok::Eof => "end of input".into(),
        }
    }
}

/// A symbol, its line, and the bytes of the text that it takes.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Symbol {
    pub(crate) tok: Tok,
    pub(crate) line: usize,
    pub(crate) start: usize,
    pub(crate) end: usize,
}

/// The number of bytes from `at` that are blanks, ends of line and comments, and the lines they end.
fn blank(text: &[u8], at: usize) -> (usize, usize) {
    let (mut end, mut lines) = (at, 0);
    while let Some(byte) = text.get(end) {
        match byte {
            b'\n' => lines += 1,
            b' ' | b'\t' | b'\r' => {}
            b'#' => {
                end += rest_of_line(text, end);
                continue;
            }
            _ => break,
        }
        end += 1;
    }
    (end - at, lines)
}

fn rest_of_line(text: &[u8], at: usize) -> usize {
    text[at..].iter().position(|byte| *byte == b'\n').unwrap_or(text.len() - at)
}

/// Every sign of the language is ASCII, so the text is read by bytes. A letter outside ASCII can
/// only be in a comment or between quotes.
pub(crate) fn tokenize(src: &str) -> Result<Vec<Symbol>, String> {
    let text = src.as_bytes();
    let mut out: Vec<Symbol> = Vec::new();
    let mut at = 0;
    let mut line = 1usize;
    let mut depth = 0i32;

    while let Some(&byte) = text.get(at) {
        let next = text.get(at + 1).copied();
        let sign = |tok: Tok, length: usize| Ok((tok, length));
        let read: Result<(Tok, usize), String> = match byte {
            b' ' | b'\t' | b'\r' => {
                at += 1;
                continue;
            }
            b'\\' if text[at + 1..].starts_with(b"\n") || text[at + 1..].starts_with(b"\r\n") => {
                at += rest_of_line(text, at) + 1;
                line += 1;
                continue;
            }
            b'#' => {
                at += rest_of_line(text, at);
                continue;
            }
            b'\n' => {
                let ended = line;
                line += 1;
                at += 1;
                if depth == 0 {
                    // A line that starts with `|` goes on with the one before it.
                    let start = at - 1;
                    let (length, lines) = blank(text, at);
                    at += length;
                    line += lines;
                    if text.get(at) != Some(&b'|') {
                        out.push(Symbol { tok: Tok::Newline, line: ended, start, end: start + 1 });
                    }
                }
                continue;
            }
            b'(' => {
                depth += 1;
                sign(Tok::LParen, 1)
            }
            b')' => {
                depth -= 1;
                sign(Tok::RParen, 1)
            }
            b'[' => {
                depth += 1;
                sign(Tok::LBracket, 1)
            }
            b']' => {
                depth -= 1;
                sign(Tok::RBracket, 1)
            }
            b',' => sign(Tok::Comma, 1),
            b':' if depth > 0 => sign(Tok::Colon, 1),
            b':' if depth == 0 => {
                let start = out.iter().rposition(|symbol| symbol.tok == Tok::Newline).map_or(0, |at| at + 1);
                let is_loop = matches!(&out[start..], [first, name, word, ..]
                    if first.tok.is("for") && matches!(name.tok, Tok::Ident(_)) && word.tok.is("in"));
                Err(if is_loop {
                    pipe_expr::statement_for_error(line)
                } else {
                    format!("line {line}: unexpected character ':'")
                })
            }
            b'=' if next == Some(b'=') => sign(Tok::EqEq, 2),
            b'=' => sign(Tok::Eq, 1),
            b'!' if next == Some(b'=') => sign(Tok::BangEq, 2),
            b'!' => Err(format!("line {line}: unexpected character '!' (use '!=' for not-equal)")),
            b'<' if next == Some(b'=') => sign(Tok::Le, 2),
            b'<' => sign(Tok::Lt, 1),
            b'>' if next == Some(b'=') => sign(Tok::Ge, 2),
            b'>' => sign(Tok::Gt, 1),
            b'|' => sign(Tok::Pipe, 1),
            b'+' => sign(Tok::Plus, 1),
            b'-' if next == Some(b'>') => sign(Tok::Arrow, 2),
            b'-' => sign(Tok::Minus, 1),
            b'*' if next == Some(b'*') => sign(Tok::StarStar, 2),
            b'*' => sign(Tok::Star, 1),
            b'/' if next == Some(b'/') => {
                if depth == 0 && out.last().is_none_or(|symbol| symbol.tok == Tok::Newline) {
                    return Err(pipe_expr::line_comment_error(line));
                }
                sign(Tok::SlashSlash, 2)
            }
            b'/' => sign(Tok::Slash, 1),
            b'%' => sign(Tok::Percent, 1),
            b';' => sign(Tok::Newline, 1),
            b'"' | b'\'' => {
                let inside = &src[at + 1..];
                let length = inside
                    .find(char::from(byte))
                    .ok_or_else(|| format!("line {line}: unterminated string literal"))?;
                sign(Tok::Str(inside[..length].to_string()), length + 2)
            }
            b'0'..=b'9' | b'.' if byte != b'.' || next.is_some_and(|next| next.is_ascii_digit()) => {
                let length = number_length(&text[at..]);
                number(&src[at..at + length], line).map(|value| (Tok::Num(value), length))
            }
            b'a'..=b'z' | b'A'..=b'Z' | b'_' => {
                let is_part = |byte: &u8| byte.is_ascii_alphanumeric() || *byte == b'_';
                let length = text[at..].iter().take_while(|byte| is_part(byte)).count();
                sign(Tok::Ident(src[at..at + length].to_string()), length)
            }
            _ => {
                let found = src[at..].chars().next().unwrap_or_default();
                Err(format!("line {line}: unexpected character '{found}'"))
            }
        };
        let (tok, length) = read?;
        let lines = if matches!(tok, Tok::Str(_)) { src[at..at + length].matches('\n').count() } else { 0 };
        out.push(Symbol { tok, line, start: at, end: at + length });
        at += length;
        line += lines;
    }
    out.push(Symbol { tok: Tok::Eof, line, start: text.len(), end: text.len() });
    Ok(out)
}

/// Digits, dots and an exponent, with its sign. What is not a number is refused by [`number`].
fn number_length(text: &[u8]) -> usize {
    let after_exponent = |at: usize| at > 0 && matches!(text[at - 1], b'e' | b'E');
    let is_part = |(at, byte): &(usize, &u8)| match byte {
        b'0'..=b'9' | b'.' | b'e' | b'E' => true,
        b'+' | b'-' => after_exponent(*at),
        _ => false,
    };
    text.iter().enumerate().take_while(is_part).count()
}

fn number(written: &str, line: usize) -> Result<f64, String> {
    let value: f64 = written.parse().map_err(|_| format!("line {line}: invalid number '{written}'"))?;
    // `1e999` parses fine but overflows to inf, which would leak into geometry and exports.
    if !value.is_finite() {
        return Err(format!("line {line}: non-finite number '{written}' (out of range)"));
    }
    Ok(value)
}
