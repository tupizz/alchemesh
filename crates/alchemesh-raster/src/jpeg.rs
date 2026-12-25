//! Reads JPEG files, for the images on surfaces: 8 bits, grey or colour, baseline or progressive.
//!
//! The names and the tables follow ITU-T T.81. Coefficients are kept for the whole image, because a
//! progressive file sends each of them in several scans.

use crate::image::Pixels;

/// The order in which a block sends its 64 frequencies.
const ZIGZAG: [u8; 64] = [
    0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21,
    28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54,
    47, 55, 62, 63,
];

type Block = [i16; 64];

#[derive(Default)]
struct Component {
    id: u8,
    /// How many blocks it has in each unit of the file.
    h: usize,
    v: usize,
    table: usize,
    /// Blocks in a row and in a column, with the ones that only fill the last unit.
    across: usize,
    down: usize,
    blocks: Vec<Block>,
    last_dc: i32,
}

/// Codes of up to 16 bits. `fast` answers the ones of up to 9 bits at once.
struct Huffman {
    fast: Vec<(u8, u8)>,
    /// For each length: the first code after the ones of this length, and where their values start.
    ends: [i32; 17],
    shift: [i32; 17],
    values: Vec<u8>,
}

impl Huffman {
    const FAST: u32 = 9;

    fn new(counts: &[u8], values: &[u8]) -> Result<Self, String> {
        let mut table = Self { fast: vec![(0, 0); 1 << Self::FAST], ends: [0; 17], shift: [0; 17], values: values.to_vec() };
        let (mut code, mut index) = (0i32, 0i32);
        for length in 1..=16 {
            table.shift[length] = index - code;
            for _ in 0..counts[length - 1] {
                if length as u32 <= Self::FAST {
                    let free = Self::FAST - length as u32;
                    let first = (code as usize) << free;
                    let run = table.fast.get_mut(first..first + (1 << free)).ok_or("a JPEG with a bad table")?;
                    run.fill((values[index as usize], length as u8));
                }
                code += 1;
                index += 1;
            }
            table.ends[length] = code;
            if code > 1 << length {
                return Err("a JPEG with a bad table".into());
            }
            code <<= 1;
        }
        Ok(table)
    }
}

/// The bits of a scan. After its end it gives zeros, as the standard asks.
struct Bits<'a> {
    data: &'a [u8],
    at: usize,
    held: u32,
    count: u32,
}

impl Bits<'_> {
    fn fill(&mut self) {
        while self.count <= 24 {
            let byte = match self.data.get(self.at..) {
                Some([0xFF, 0, ..]) => { self.at += 2; 0xFF }
                // A marker ends the bits. It stays, for the code that reads markers.
                Some([0xFF, ..] | []) | None => 0,
                Some([byte, ..]) => { self.at += 1; *byte }
            };
            self.held |= u32::from(byte) << (24 - self.count);
            self.count += 8;
        }
    }

    fn take(&mut self, n: u32) -> i32 {
        if n == 0 {
            return 0;
        }
        self.fill();
        let v = self.held >> (32 - n);
        self.held <<= n;
        self.count -= n;
        v as i32
    }

    /// A number of `n` bits whose first bit is its sign.
    fn signed(&mut self, n: u32) -> i32 {
        let v = self.take(n);
        if n > 0 && v < 1 << (n - 1) { v - (1 << n) + 1 } else { v }
    }

    fn symbol(&mut self, table: &Huffman) -> Result<u8, String> {
        self.fill();
        let (value, length) = table.fast[(self.held >> (32 - Huffman::FAST)) as usize];
        if length > 0 {
            self.held <<= length;
            self.count -= u32::from(length);
            return Ok(value);
        }
        for length in 1..=16u32 {
            let code = (self.held >> (32 - length)) as i32;
            if code < table.ends[length as usize] {
                self.held <<= length;
                self.count -= length;
                let index = code + table.shift[length as usize];
                return table.values.get(index as usize).copied().ok_or_else(|| "a JPEG with a bad code".into());
            }
        }
        Err("a JPEG with a bad code".into())
    }
}

/// What one scan sends: the frequencies `from..=to`, down to the bit `low`. `high` is 0 the first time.
struct Scan<'a> {
    from: usize,
    to: usize,
    high: u8,
    low: u8,
    /// Blocks left in a run of blocks where nothing more changes.
    idle: u32,
    bits: Bits<'a>,
}

impl Scan<'_> {
    fn block(&mut self, block: &mut Block, last_dc: &mut i32, dc: Option<&Huffman>, ac: Option<&Huffman>) -> Result<(), String> {
        const NO_TABLE: &str = "a JPEG without a table";
        let mut k = self.from;
        if k == 0 {
            if self.high == 0 {
                let size = self.bits.symbol(dc.ok_or(NO_TABLE)?)?;
                *last_dc = last_dc.wrapping_add(self.bits.signed(u32::from(size.min(16))));
                block[0] = (*last_dc << self.low) as i16;
            } else if self.bits.take(1) == 1 {
                block[0] |= 1 << self.low;
            }
            k = 1;
        }
        if self.to == 0 {
            return Ok(());
        }
        if self.high > 0 {
            return self.refine(block, k, ac.ok_or(NO_TABLE)?);
        }
        if self.idle > 0 {
            self.idle -= 1;
            return Ok(());
        }
        let ac = ac.ok_or(NO_TABLE)?;
        while k <= self.to {
            let symbol = self.bits.symbol(ac)?;
            let (skip, size) = (u32::from(symbol >> 4), u32::from(symbol & 15));
            if size == 0 {
                if skip < 15 {
                    self.idle = (1 << skip) - 1 + self.bits.take(skip) as u32;
                    break;
                }
                k += 16;
                continue;
            }
            k += skip as usize;
            let value = self.bits.signed(size);
            if k <= self.to {
                block[usize::from(ZIGZAG[k])] = (value << self.low) as i16;
            }
            k += 1;
        }
        Ok(())
    }

    /// One more bit for the frequencies that are not zero, and new ones between them.
    fn refine(&mut self, block: &mut Block, mut k: usize, ac: &Huffman) -> Result<(), String> {
        let bit = 1i16 << self.low;
        while k <= self.to {
            let (mut skip, mut new) = (64, 0);
            if self.idle == 0 {
                let symbol = self.bits.symbol(ac)?;
                skip = u32::from(symbol >> 4);
                if symbol & 15 > 0 {
                    new = if self.bits.take(1) == 1 { bit } else { -bit };
                } else if skip < 15 {
                    self.idle = (1 << skip) + self.bits.take(skip) as u32;
                    skip = 64;
                }
            }
            while k <= self.to {
                let value = &mut block[usize::from(ZIGZAG[k])];
                k += 1;
                if *value != 0 {
                    if self.bits.take(1) == 1 && *value & bit == 0 {
                        *value = value.wrapping_add(if *value > 0 { bit } else { -bit });
                    }
                } else if skip == 0 {
                    *value = new;
                    break;
                } else {
                    skip -= 1;
                }
            }
            if self.idle > 0 {
                self.idle -= 1;
                break;
            }
        }
        Ok(())
    }
}

pub(crate) fn read(file: &[u8], largest: usize) -> Result<Pixels, String> {
    const SHORT: &str = "a JPEG that ends early";
    let mut scales = [[0u16; 64]; 4];
    let mut tables: [[Option<Huffman>; 4]; 2] = Default::default();
    let mut parts: Vec<Component> = Vec::new();
    let (mut w, mut h, mut units, mut pause) = (0, 0, [0, 0], 0);
    let mut progressive = false;
    let mut plain_rgb = false;
    let mut scans = 0;
    let mut at = 2;
    loop {
        // Bytes between two segments mean nothing.
        while file.get(at).is_some_and(|&b| b != 0xFF) || file.get(at + 1).is_some_and(|&b| b == 0xFF || b == 0) {
            at += 1;
        }
        let Some(&marker) = file.get(at + 1) else { break };
        at += 2;
        match marker {
            0xD9 => break,
            0x01 | 0xD0..=0xD8 => continue,
            _ => {}
        }
        let size = file.get(at..at + 2).map(|s| usize::from(u16::from_be_bytes([s[0], s[1]]))).ok_or(SHORT)?;
        let mut body = file.get(at + 2..at + size.max(2)).ok_or(SHORT)?;
        at += size.max(2);
        match marker {
            0xDB => {
                while let Some((&head, after)) = body.split_first() {
                    let wide = usize::from(head >> 4 > 0) + 1;
                    let values = after.get(..64 * wide).ok_or(SHORT)?;
                    for (i, v) in values.chunks_exact(wide).enumerate() {
                        let v = v.iter().fold(0, |sum, &b| sum << 8 | u16::from(b));
                        scales[usize::from(head & 3)][usize::from(ZIGZAG[i])] = v;
                    }
                    body = &after[64 * wide..];
                }
            }
            0xC4 => {
                while body.len() >= 17 {
                    let (head, after) = body.split_at(17);
                    let count = head[1..].iter().map(|&c| usize::from(c)).sum();
                    let values = after.get(..count).ok_or(SHORT)?;
                    tables[usize::from(head[0] >> 4 & 1)][usize::from(head[0] & 3)] = Some(Huffman::new(&head[1..], values)?);
                    body = &after[count..];
                }
            }
            0xDD => pause = body.get(..2).map(|b| usize::from(u16::from_be_bytes([b[0], b[1]]))).ok_or(SHORT)?,
            // Adobe writes here whether the colours are plain red, green and blue.
            0xEE if body.starts_with(b"Adobe") => plain_rgb = body.get(11) == Some(&0),
            0xC0..=0xC2 if parts.is_empty() => {
                progressive = marker == 0xC2;
                let &[8, h1, h0, w1, w0, count, ref rest @ ..] = body else {
                    return Err("a JPEG that does not have 8 bits".into());
                };
                (w, h) = (usize::from(u16::from_be_bytes([w1, w0])), usize::from(u16::from_be_bytes([h1, h0])));
                if w == 0 || h == 0 || w * h > largest {
                    return Err(format!("an image of {w} x {h} pixels"));
                }
                if !matches!(count, 1 | 3) || rest.len() < 3 * usize::from(count) {
                    return Err(format!("a JPEG with {count} colours"));
                }
                parts = rest.chunks_exact(3).take(usize::from(count)).map(|c| Component {
                    id: c[0], h: usize::from(c[1] >> 4), v: usize::from(c[1] & 15), table: usize::from(c[2] & 3),
                    ..Default::default()
                }).collect();
                if parts.iter().any(|c| !(1..=4).contains(&c.h) || !(1..=4).contains(&c.v)) {
                    return Err("a JPEG with a bad size of its colours".into());
                }
                let (hs, vs) = most(&parts);
                units = [w.div_ceil(8 * hs), h.div_ceil(8 * vs)];
                for c in &mut parts {
                    (c.across, c.down) = (units[0] * c.h, units[1] * c.v);
                    c.blocks = vec![[0; 64]; c.across * c.down];
                }
            }
            0xC3 | 0xC5..=0xC7 | 0xC9..=0xCF => return Err("a JPEG of a rare kind".into()),
            0xDA => {
                // Real files have about ten. Thousands of empty ones would only keep the program busy.
                scans += 1;
                if scans > 64 {
                    return Err("a JPEG with too many scans".into());
                }
                let (&count, rest) = body.split_first().ok_or(SHORT)?;
                let chosen = rest.chunks_exact(2).take(usize::from(count)).map(|s| {
                    let which = parts.iter().position(|c| c.id == s[0]).ok_or("a JPEG scan of an unknown colour")?;
                    Ok((which, usize::from(s[1] >> 4 & 3), usize::from(s[1] & 3)))
                }).collect::<Result<Vec<_>, String>>()?;
                let &[from, to, bits, ..] = rest.get(2 * usize::from(count)..).ok_or(SHORT)? else {
                    return Err(SHORT.into());
                };
                let (from, to, high, low) = if progressive { (from, to, bits >> 4, bits & 15) } else { (0, 63, 0, 0) };
                if to > 63 || from > to || low > 13 {
                    return Err("a JPEG with a bad scan".into());
                }
                let bits = Bits { data: file, at, held: 0, count: 0 };
                let mut scan = Scan { from: usize::from(from), to: usize::from(to), high, low, idle: 0, bits };
                read_scan(&mut scan, &mut parts, &chosen, &tables, [w, h], units, pause)?;
                at = scan.bits.at;
            }
            _ => {}
        }
    }
    if parts.is_empty() {
        return Err("a JPEG without an image".into());
    }
    Ok((w, h, pixels(&parts, &scales, [w, h], plain_rgb)))
}

/// The largest number of blocks that a colour has in a unit, across and down.
fn most(parts: &[Component]) -> (usize, usize) {
    parts.iter().fold((1, 1), |(h, v), c| (h.max(c.h), v.max(c.v)))
}

fn read_scan(
    scan: &mut Scan<'_>,
    parts: &mut [Component],
    chosen: &[(usize, usize, usize)],
    tables: &[[Option<Huffman>; 4]; 2],
    size: [usize; 2],
    units: [usize; 2],
    pause: usize,
) -> Result<(), String> {
    // A scan of one colour has only the blocks that the image needs, one by one.
    let (hs, vs) = most(parts);
    let alone = match chosen {
        &[(which, ..)] => Some([(size[0] * parts[which].h).div_ceil(8 * hs), (size[1] * parts[which].v).div_ceil(8 * vs)]),
        _ => None,
    };
    let [columns, rows] = alone.unwrap_or(units);
    for unit in 0..columns * rows {
        if pause > 0 && unit > 0 && unit % pause == 0 {
            // A restart: whole bytes again, and nothing is remembered.
            scan.bits.held = 0;
            scan.bits.count = 0;
            scan.idle = 0;
            let data = scan.bits.data;
            while data.get(scan.bits.at..scan.bits.at + 2).is_some_and(|m| m[0] != 0xFF || m[1] == 0) {
                scan.bits.at += 1;
            }
            if data.get(scan.bits.at + 1).is_some_and(|m| (0xD0..=0xD7).contains(m)) {
                scan.bits.at += 2;
            }
            parts.iter_mut().for_each(|c| c.last_dc = 0);
        }
        let (x, y) = (unit % columns, unit / columns);
        for &(which, dc, ac) in chosen {
            let c = &mut parts[which];
            let (h, v) = if alone.is_some() { (1, 1) } else { (c.h, c.v) };
            for i in 0..h * v {
                let place = (y * v + i / h) * c.across + x * h + i % h;
                scan.block(&mut c.blocks[place], &mut c.last_dc, tables[0][dc].as_ref(), tables[1][ac].as_ref())?;
            }
        }
    }
    parts.iter_mut().for_each(|c| c.last_dc = 0);
    Ok(())
}

fn pixels(parts: &[Component], scales: &[[u16; 64]; 4], [w, h]: [usize; 2], plain_rgb: bool) -> Vec<[u8; 4]> {
    let waves = waves();
    let planes: Vec<Vec<u8>> = parts.iter().map(|c| {
        let mut plane = vec![0; c.across * c.down * 64];
        for (i, block) in c.blocks.iter().enumerate() {
            let corner = (i / c.across) * c.across * 64 + (i % c.across) * 8;
            draw_block(block, &scales[c.table], &waves, &mut plane[corner..], c.across * 8);
        }
        plane
    }).collect();
    let (hs, vs) = most(parts);
    let mut rgba = Vec::with_capacity(w * h);
    for y in 0..h {
        for x in 0..w {
            let v = |k: usize| planes[k][(y * parts[k].v / vs) * parts[k].across * 8 + x * parts[k].h / hs];
            let first = v(0);
            if parts.len() < 3 {
                rgba.push([first, first, first, 255]);
                continue;
            }
            let (second, third) = (v(1), v(2));
            if plain_rgb {
                rgba.push([first, second, third, 255]);
                continue;
            }
            // JFIF: brightness, and how blue and how red it is, as 16.16 numbers.
            let (l, blue, red) = ((i32::from(first) << 16) + (1 << 15), i32::from(second) - 128, i32::from(third) - 128);
            let byte = |v: i32| (v >> 16).clamp(0, 255) as u8;
            rgba.push([byte(l + 91_881 * red), byte(l - 22_554 * blue - 46_802 * red), byte(l + 116_130 * blue), 255]);
        }
    }
    rgba
}

/// The eight cosines of the transform, as `[frequency][place]`.
fn waves() -> [[f32; 8]; 8] {
    std::array::from_fn(|u| {
        let scale = if u == 0 { 0.5f32.sqrt() } else { 1.0 } * 0.5;
        std::array::from_fn(|x| scale * ((2 * x + 1) as f32 * u as f32 * std::f32::consts::PI / 16.0).cos())
    })
}

/// Turns the frequencies of a block into its 8 by 8 pixels: columns first, then rows.
fn draw_block(block: &Block, scale: &[u16; 64], waves: &[[f32; 8]; 8], out: &mut [u8], stride: usize) {
    if block[1..].iter().all(|&v| v == 0) {
        let flat = (f32::from(block[0]) * f32::from(scale[0]) / 8.0 + 128.5).clamp(0.0, 255.0) as u8;
        (0..8).for_each(|y| out[y * stride..][..8].fill(flat));
        return;
    }
    let mut half = [[0.0f32; 8]; 8];
    for (v, wave) in waves.iter().enumerate() {
        for u in 0..8 {
            let value = f32::from(block[v * 8 + u]) * f32::from(scale[v * 8 + u]);
            if value != 0.0 {
                (0..8).for_each(|y| half[y][u] += value * wave[y]);
            }
        }
    }
    for (y, row) in half.iter().enumerate() {
        let mut line = [128.5f32; 8];
        for (value, wave) in row.iter().zip(waves) {
            (0..8).for_each(|x| line[x] += value * wave[x]);
        }
        out[y * stride..][..8].copy_from_slice(&line.map(|v| v.clamp(0.0, 255.0) as u8));
    }
}
