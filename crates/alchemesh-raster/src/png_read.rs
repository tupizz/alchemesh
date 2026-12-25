//! Reads PNG files, for the images on surfaces.

use crate::image::Pixels;

/// The bytes of a zlib stream, up to a size. It comes from the crate above, which reads ZIP too.
pub type Inflate = fn(&[u8], usize) -> Result<Vec<u8>, String>;

pub(crate) fn read(file: &[u8], inflate: Inflate, largest: usize) -> Result<Pixels, String> {
    let mut rest = file.get(8..).ok_or("a PNG without a header")?;
    let (mut header, mut palette, mut clear, mut packed): (&[u8], &[u8], &[u8], Vec<u8>) = (&[], &[], &[], Vec::new());
    while let Some((start, after)) = rest.split_at_checked(8) {
        let size = u32::from_be_bytes([start[0], start[1], start[2], start[3]]) as usize;
        let body = after.get(..size).ok_or("a PNG that ends early")?;
        match &start[4..] {
            b"IHDR" => header = body,
            b"PLTE" => palette = body,
            b"tRNS" => clear = body,
            b"IDAT" => packed.extend_from_slice(body),
            b"IEND" => break,
            _ => {}
        }
        rest = after.get(size + 4..).unwrap_or(&[]);
    }
    let &[w0, w1, w2, w3, h0, h1, h2, h3, depth, kind, _, _, woven] = header else {
        return Err("a PNG without a header".into());
    };
    let (w, h) = (u32::from_be_bytes([w0, w1, w2, w3]) as usize, u32::from_be_bytes([h0, h1, h2, h3]) as usize);
    if w == 0 || h == 0 || w.saturating_mul(h) > largest {
        return Err(format!("an image of {w} x {h} pixels"));
    }
    let channels = match (kind, depth) {
        (0, 1 | 2 | 4 | 8 | 16) | (3, 1 | 2 | 4 | 8) => 1,
        (2, 8 | 16) => 3,
        (4, 8 | 16) => 2,
        (6, 8 | 16) => 4,
        _ => return Err(format!("a PNG of kind {kind} with {depth} bits")),
    };
    let bits = channels * usize::from(depth);

    // An interlaced file has seven smaller images: first column and row, then the steps.
    const WHOLE: [[usize; 4]; 1] = [[0, 0, 1, 1]];
    const WOVEN: [[usize; 4]; 7] =
        [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
    let passes: &[_] = if woven == 1 { &WOVEN } else { &WHOLE };
    let part = |&[x, y, dx, dy]: &[usize; 4]| {
        let (columns, rows) = (w.saturating_sub(x).div_ceil(dx), h.saturating_sub(y).div_ceil(dy));
        (columns, if columns == 0 { 0 } else { rows }, (columns * bits).div_ceil(8))
    };
    let size = passes.iter().map(part).map(|(_, rows, row)| rows * (row + 1)).sum();
    let mut raw = inflate(&packed, size)?;
    if raw.len() < size {
        return Err("a PNG that ends early".into());
    }

    let pixel = |row: &[u8], x: usize| -> [u8; 4] {
        // The channel `k`, as it is in the file for few bits, and its upper byte for many.
        let raw = |k: usize| match depth {
            8 => u16::from(row[x * channels + k]),
            16 => u16::from_be_bytes([row[(x * channels + k) * 2], row[(x * channels + k) * 2 + 1]]),
            _ => {
                let bit = x * usize::from(depth);
                u16::from(row[bit / 8] >> (8 - usize::from(depth) - bit % 8)) & ((1 << depth) - 1)
            }
        };
        let byte = |v: u16| match depth {
            8 => v as u8,
            16 => (v >> 8) as u8,
            _ => (v * 255 / ((1 << depth) - 1)) as u8,
        };
        // One colour of the file can be the transparent one.
        let shown = |channels: usize| {
            let same = (0..channels).all(|k| clear.get(2 * k..2 * k + 2).is_some_and(|c| u16::from_be_bytes([c[0], c[1]]) == raw(k)));
            if same { 0 } else { 255 }
        };
        match kind {
            0 => { let v = byte(raw(0)); [v, v, v, shown(1)] }
            2 => [byte(raw(0)), byte(raw(1)), byte(raw(2)), shown(3)],
            3 => {
                let i = usize::from(raw(0));
                let colour = palette.get(3 * i..3 * i + 3).unwrap_or(&[0, 0, 0]);
                [colour[0], colour[1], colour[2], clear.get(i).copied().unwrap_or(255)]
            }
            4 => { let v = byte(raw(0)); [v, v, v, byte(raw(1))] }
            _ => [byte(raw(0)), byte(raw(1)), byte(raw(2)), byte(raw(3))],
        }
    };
    let mut rgba = vec![[0; 4]; w * h];
    let mut from = 0;
    for pass in passes {
        let (columns, rows, row) = part(pass);
        let [x0, y0, dx, dy] = *pass;
        unfilter(&mut raw[from..from + rows * (row + 1)], row, bits.div_ceil(8))?;
        for y in 0..rows {
            let line = &raw[from + y * (row + 1) + 1..][..row];
            let out = &mut rgba[(y0 + y * dy) * w..][..w];
            for x in 0..columns {
                out[x0 + x * dx] = pixel(line, x);
            }
        }
        from += rows * (row + 1);
    }
    Ok((w, h, rgba))
}

/// Each row says how its bytes were predicted from the pixel before and from the row above.
fn unfilter(raw: &mut [u8], row: usize, step: usize) -> Result<(), String> {
    let mut above = vec![0; row];
    for line in raw.chunks_exact_mut(row + 1) {
        let (kind, line) = line.split_at_mut(1);
        match kind[0] {
            0 => {}
            1 => (step..row).for_each(|i| line[i] = line[i].wrapping_add(line[i - step])),
            2 => line.iter_mut().zip(&above).for_each(|(v, &up)| *v = v.wrapping_add(up)),
            3 => {
                for i in 0..row {
                    let left = if i < step { 0 } else { u16::from(line[i - step]) };
                    line[i] = line[i].wrapping_add(((left + u16::from(above[i])) / 2) as u8);
                }
            }
            4 => {
                for i in 0..row {
                    let [left, corner] = if i < step { [0, 0] } else { [line[i - step], above[i - step]].map(i16::from) };
                    let up = i16::from(above[i]);
                    let [a, b, c] = [up - corner, left - corner, left + up - 2 * corner].map(i16::abs);
                    let guess = if a <= b && a <= c { left } else if b <= c { up } else { corner };
                    line[i] = line[i].wrapping_add(guess as u8);
                }
            }
            other => return Err(format!("a PNG row with the filter {other}")),
        }
        above.copy_from_slice(line);
    }
    Ok(())
}
