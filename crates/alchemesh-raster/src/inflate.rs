//! Reads DEFLATE (RFC 1951) and zlib (RFC 1950) data, and never writes more than it was allowed to.

const MAX_HUFF_BITS: usize = 15;

struct BitReader<'a> {
    data: &'a [u8],
    byte_pos: usize,
    bit_buf: u64,
    bit_count: u32,
}

impl<'a> BitReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self {
            data,
            byte_pos: 0,
            bit_buf: 0,
            bit_count: 0,
        }
    }

    fn refill(&mut self) {
        while self.bit_count <= 56 && self.byte_pos < self.data.len() {
            self.bit_buf |= u64::from(self.data[self.byte_pos]) << self.bit_count;
            self.byte_pos += 1;
            self.bit_count += 8;
        }
    }

    fn read_bits(&mut self, n: u32) -> Result<u32, String> {
        if n == 0 {
            return Ok(0);
        }
        if self.bit_count < n {
            self.refill();
        }
        if self.bit_count < n {
            return Err("unexpected end of DEFLATE stream".into());
        }
        let val = (self.bit_buf & ((1u64 << n) - 1)) as u32;
        self.bit_buf >>= n;
        self.bit_count -= n;
        Ok(val)
    }

    fn align_byte(&mut self) {
        let discard = self.bit_count % 8;
        self.bit_buf >>= discard;
        self.bit_count -= discard;
    }

    fn read_exact_bytes(&mut self, len: usize) -> Result<Vec<u8>, String> {
        self.align_byte();
        let mut out = Vec::with_capacity(len);
        while out.len() < len && self.bit_count >= 8 {
            out.push((self.bit_buf & 0xFF) as u8);
            self.bit_buf >>= 8;
            self.bit_count -= 8;
        }
        let rem = len - out.len();
        let end = self
            .byte_pos
            .checked_add(rem)
            .ok_or_else(|| "DEFLATE stored block length overflow".to_string())?;
        if end > self.data.len() {
            return Err("truncated DEFLATE stored block".into());
        }
        out.extend_from_slice(&self.data[self.byte_pos..end]);
        self.byte_pos = end;
        Ok(out)
    }
}

struct HuffmanTree {
    counts: [u16; MAX_HUFF_BITS + 1],
    symbols: Vec<u16>,
    max_bits: usize,
}

impl HuffmanTree {
    fn from_lengths(lengths: &[u8]) -> Result<Self, String> {
        let mut counts = [0u16; MAX_HUFF_BITS + 1];
        let mut max_bits = 0usize;
        for &len in lengths {
            let l = usize::from(len);
            if l > MAX_HUFF_BITS {
                return Err("DEFLATE Huffman code length exceeds 15 bits".into());
            }
            if l > 0 {
                counts[l] = counts[l]
                    .checked_add(1)
                    .ok_or_else(|| "DEFLATE Huffman count overflow".to_string())?;
                if l > max_bits {
                    max_bits = l;
                }
            }
        }
        if max_bits == 0 {
            return Ok(Self {
                counts,
                symbols: Vec::new(),
                max_bits: 0,
            });
        }
        // Check over-subscribed code space (RFC 1951 §3.2.2).
        let mut left: i32 = 1;
        for &c in &counts[1..=max_bits] {
            left = (left << 1) - i32::from(c);
            if left < 0 {
                return Err("over-subscribed DEFLATE Huffman tree".into());
            }
        }
        let mut offsets = [0usize; MAX_HUFF_BITS + 1];
        let mut total = 0usize;
        for bits in 1..=max_bits {
            offsets[bits] = total;
            total += usize::from(counts[bits]);
        }
        let mut symbols = vec![0u16; total];
        for (sym, &len) in lengths.iter().enumerate() {
            let l = usize::from(len);
            if l > 0 {
                symbols[offsets[l]] = sym as u16;
                offsets[l] += 1;
            }
        }
        Ok(Self {
            counts,
            symbols,
            max_bits,
        })
    }

    fn decode(&self, br: &mut BitReader<'_>) -> Result<u16, String> {
        if self.max_bits == 0 {
            return Err("empty DEFLATE Huffman tree".into());
        }
        let mut code: i32 = 0;
        let mut first: i32 = 0;
        let mut index: usize = 0;
        for len in 1..=self.max_bits {
            code |= br.read_bits(1)? as i32;
            let count = i32::from(self.counts[len]);
            if code - count < first {
                return self
                    .symbols
                    .get(index + (code - first) as usize)
                    .copied()
                    .ok_or_else(|| "DEFLATE Huffman symbol out of bounds".into());
            }
            index += count as usize;
            first = (first + count) << 1;
            code <<= 1;
        }
        Err("invalid DEFLATE Huffman code".into())
    }
}

fn fixed_trees() -> Result<(HuffmanTree, HuffmanTree), String> {
    let mut lit_lengths = [0u8; 288];
    lit_lengths[0..144].fill(8);
    lit_lengths[144..256].fill(9);
    lit_lengths[256..280].fill(7);
    lit_lengths[280..288].fill(8);
    let dist_lengths = [5u8; 32];
    Ok((
        HuffmanTree::from_lengths(&lit_lengths)?,
        HuffmanTree::from_lengths(&dist_lengths)?,
    ))
}

fn read_dynamic_trees(br: &mut BitReader<'_>) -> Result<(HuffmanTree, HuffmanTree), String> {
    const CL_ORDER: [usize; 19] = [
        16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
    ];
    let hlit = br.read_bits(5)? as usize + 257;
    let hdist = br.read_bits(5)? as usize + 1;
    let hclen = br.read_bits(4)? as usize + 4;
    if hlit > 286 || hdist > 30 {
        return Err("DEFLATE dynamic Huffman header out of range".into());
    }
    let mut cl_lengths = [0u8; 19];
    for &idx in &CL_ORDER[..hclen] {
        cl_lengths[idx] = br.read_bits(3)? as u8;
    }
    let cl_tree = HuffmanTree::from_lengths(&cl_lengths)?;
    let total = hlit + hdist;
    let mut lengths = Vec::with_capacity(total);
    while lengths.len() < total {
        let sym = cl_tree.decode(br)?;
        match sym {
            0..=15 => lengths.push(sym as u8),
            16 => {
                let Some(&prev) = lengths.last() else {
                    return Err("DEFLATE repeat code 16 with no previous length".into());
                };
                let repeat = br.read_bits(2)? as usize + 3;
                if lengths.len() + repeat > total {
                    return Err("DEFLATE code length repeat overflow".into());
                }
                lengths.resize(lengths.len() + repeat, prev);
            }
            17 => {
                let repeat = br.read_bits(3)? as usize + 3;
                if lengths.len() + repeat > total {
                    return Err("DEFLATE zero length repeat overflow".into());
                }
                lengths.resize(lengths.len() + repeat, 0);
            }
            18 => {
                let repeat = br.read_bits(7)? as usize + 11;
                if lengths.len() + repeat > total {
                    return Err("DEFLATE long zero length repeat overflow".into());
                }
                lengths.resize(lengths.len() + repeat, 0);
            }
            _ => return Err("invalid DEFLATE code-length symbol".into()),
        }
    }
    let lit_tree = HuffmanTree::from_lengths(&lengths[..hlit])?;
    let dist_tree = HuffmanTree::from_lengths(&lengths[hlit..])?;
    Ok((lit_tree, dist_tree))
}

/// Decompress a raw RFC 1951 DEFLATE stream (as stored in ZIP method 8), enforcing `max_output`.
pub fn inflate_raw(data: &[u8], max_output: usize) -> Result<Vec<u8>, String> {
    const LEN_BASE: [usize; 29] = [
        3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115,
        131, 163, 195, 227, 258,
    ];
    const LEN_EXTRA: [u32; 29] = [
        0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
    ];
    const DIST_BASE: [usize; 30] = [
        1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537,
        2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
    ];
    const DIST_EXTRA: [u32; 30] = [
        0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12,
        13, 13,
    ];

    let mut br = BitReader::new(data);
    let mut out = Vec::with_capacity(data.len().saturating_mul(2).min(max_output));

    loop {
        let bfinal = br.read_bits(1)?;
        let btype = br.read_bits(2)?;
        match btype {
            0 => {
                let hdr = br.read_exact_bytes(4)?;
                let len = u16::from_le_bytes([hdr[0], hdr[1]]) as usize;
                let nlen = u16::from_le_bytes([hdr[2], hdr[3]]);
                if (len as u16) != !nlen {
                    return Err("DEFLATE stored block length complement mismatch".into());
                }
                if out.len().saturating_add(len) > max_output {
                    return Err(format!(
                        "DEFLATE output exceeds max size ({max_output} bytes)"
                    ));
                }
                let raw = br.read_exact_bytes(len)?;
                out.extend_from_slice(&raw);
            }
            1 | 2 => {
                let (lit_tree, dist_tree) = if btype == 1 {
                    fixed_trees()?
                } else {
                    read_dynamic_trees(&mut br)?
                };
                loop {
                    let sym = lit_tree.decode(&mut br)?;
                    if sym < 256 {
                        if out.len() >= max_output {
                            return Err(format!(
                                "DEFLATE output exceeds max size ({max_output} bytes)"
                            ));
                        }
                        out.push(sym as u8);
                    } else if sym == 256 {
                        break;
                    } else {
                        let len_idx = usize::from(sym - 257);
                        if len_idx >= LEN_BASE.len() {
                            return Err(format!("invalid DEFLATE length symbol {sym}"));
                        }
                        let length = LEN_BASE[len_idx] + br.read_bits(LEN_EXTRA[len_idx])? as usize;
                        let dist_sym = usize::from(dist_tree.decode(&mut br)?);
                        if dist_sym >= DIST_BASE.len() {
                            return Err(format!("invalid DEFLATE distance symbol {dist_sym}"));
                        }
                        let dist =
                            DIST_BASE[dist_sym] + br.read_bits(DIST_EXTRA[dist_sym])? as usize;
                        if dist > out.len() {
                            return Err("DEFLATE back-reference before start of output".into());
                        }
                        if out.len().saturating_add(length) > max_output {
                            return Err(format!(
                                "DEFLATE output exceeds max size ({max_output} bytes)"
                            ));
                        }
                        for _ in 0..length {
                            let b = out[out.len() - dist];
                            out.push(b);
                        }
                    }
                }
            }
            _ => return Err("invalid DEFLATE block type 3".into()),
        }
        if bfinal != 0 {
            break;
        }
    }
    Ok(out)
}

fn adler32(data: &[u8]) -> u32 {
    const MOD_ADLER: u32 = 65_521;
    let mut a: u32 = 1;
    let mut b: u32 = 0;
    for &byte in data {
        a = (a + u32::from(byte)) % MOD_ADLER;
        b = (b + a) % MOD_ADLER;
    }
    (b << 16) | a
}

/// Decompress a zlib-wrapped (RFC 1950) DEFLATE stream, enforcing `max_output` and Adler-32 integrity.
pub fn inflate_zlib(data: &[u8], max_output: usize) -> Result<Vec<u8>, String> {
    if data.len() < 6 {
        return Err("zlib stream too short".into());
    }
    let cmf = data[0];
    let flg = data[1];
    if (cmf & 0x0F) != 8 {
        return Err(format!(
            "unsupported zlib compression method {}",
            cmf & 0x0F
        ));
    }
    if ((u16::from(cmf) << 8) | u16::from(flg)) % 31 != 0 {
        return Err("invalid zlib header checksum".into());
    }
    let has_dict = (flg & 0x20) != 0;
    let start = if has_dict { 6 } else { 2 };
    if data.len() < start + 4 {
        return Err("truncated zlib stream".into());
    }
    let out = inflate_raw(&data[start..data.len() - 4], max_output)?;
    let expected = u32::from_be_bytes([
        data[data.len() - 4],
        data[data.len() - 3],
        data[data.len() - 2],
        data[data.len() - 1],
    ]);
    let actual = adler32(&out);
    if actual != expected {
        return Err(format!(
            "zlib Adler-32 mismatch (expected 0x{expected:08X}, got 0x{actual:08X})"
        ));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::{adler32, inflate_raw, inflate_zlib};

    #[test]
    fn inflate_stored_fixed_and_dynamic_blocks() {
        // 1. Stored block (BFINAL=1, BTYPE=00): "hello"
        let stored = [0x01u8, 0x05, 0x00, 0xFA, 0xFF, b'h', b'e', b'l', b'l', b'o'];
        assert_eq!(inflate_raw(&stored, 64).expect("stored"), b"hello");

        // 2. Fixed Huffman (zlib/python raw deflate of "Hello, Sculta! Hello, Sculta!")
        // Verified raw RFC 1951 bytes for b"Hello, Sculta! Hello, Sculta!" (fixed Huffman, method 8):
        // Generated via standard deflate:
        // "aaaaa" in fixed Huffman: literal 'a' (97 -> 8-bit code 0x91 rev = 0b10001001), len=4 (sym 258 -> 7-bit 0b0000010), dist=1 (5-bit 0b00000), EOB (sym 256 -> 7-bit 0b0000000)
        // Let's also verify a known RFC 1951 fixed-Huffman stream for "hello":
        // Python zlib.compressobj(wbits=-15).compress(b"hello") + flush():
        let fixed_hello = [0xCB, 0x48, 0xCD, 0xC9, 0xC9, 0x07, 0x00];
        assert_eq!(
            inflate_raw(&fixed_hello, 64).expect("fixed hello"),
            b"hello"
        );

        // 3. Repeated string with LZ77 back-reference (fixed Huffman, zlib wbits=-15):
        let rep_hello = [203, 72, 205, 201, 201, 87, 200, 64, 144, 0];
        assert_eq!(
            inflate_raw(&rep_hello, 64).expect("lz77 repeat"),
            b"hello hello hello"
        );

        // 4. Dynamic Huffman (BTYPE=2) compressed 3MF-style vertex XML (zlib level=9, wbits=-15):
        let dynamic_xml_deflate: &[u8] = &[
            109, 213, 91, 110, 194, 48, 16, 133, 225, 247, 174, 2, 177, 128, 83, 207, 197, 151,
            145, 160, 187, 97, 3, 85, 85, 209, 174, 190, 208, 56, 49, 178, 207, 91, 30, 62, 156,
            17, 227, 95, 185, 124, 223, 62, 191, 110, 247, 211, 253, 122, 78, 72, 41, 157, 79, 63,
            199, 211, 239, 254, 244, 254, 241, 118, 25, 78, 160, 182, 185, 122, 56, 49, 2, 21, 94,
            54, 40, 126, 72, 6, 13, 37, 54, 168, 227, 196, 66, 160, 35, 116, 131, 113, 64, 230, 10,
            36, 247, 55, 151, 113, 98, 16, 89, 97, 109, 147, 99, 68, 230, 26, 138, 244, 19, 229,
            128, 170, 68, 6, 154, 119, 217, 198, 187, 153, 124, 158, 84, 55, 58, 166, 164, 80, 97,
            125, 53, 253, 143, 254, 63, 51, 51, 106, 200, 125, 59, 99, 78, 10, 29, 181, 111, 231,
            101, 204, 198, 100, 70, 244, 245, 244, 87, 62, 41, 149, 21, 218, 247, 51, 198, 84, 97,
            178, 193, 247, 13, 141, 219, 38, 148, 6, 74, 95, 145, 188, 92, 56, 118, 223, 18, 162,
            47, 105, 204, 217, 175, 222, 36, 21, 178, 47, 105, 92, 57, 42, 13, 86, 231, 42, 250,
            28, 147, 116, 148, 52, 119, 65, 97, 70, 179, 165, 11, 101, 169, 233, 227, 247, 101, 41,
            131, 202, 6, 141, 57, 13, 10, 3, 89, 215, 54, 104, 150, 9, 53, 207, 113, 80, 40, 136,
            182, 212, 65, 11, 54, 131, 202, 146, 7, 149, 14, 247, 185, 14, 218, 176, 101, 148, 186,
            228, 65, 101, 65, 164, 185, 14, 90, 177, 53, 136, 45, 121, 80, 25, 176, 178, 228, 193,
            164, 39, 228, 152, 243, 160, 21, 187, 160, 233, 146, 7, 149, 143, 147, 242, 90, 7, 171,
            211, 29, 218, 230, 60, 40, 204, 200, 178, 212, 65, 59, 246, 130, 234, 75, 30, 84, 86,
            68, 93, 62, 27, 59, 252, 3,
        ];
        assert_eq!(
            (dynamic_xml_deflate[0] >> 1) & 3,
            2,
            "must be BTYPE=2 dynamic Huffman"
        );
        let expected_xml: String = (0..40)
            .map(|i| {
                format!(
                    "<vertex x=\"{:.3}\" y=\"{:.3}\" z=\"{:.3}\"/>\n",
                    f64::from(i) * 1.23,
                    f64::from((i * 7) % 19),
                    f64::from((i * 13) % 23)
                )
            })
            .collect();
        assert_eq!(
            inflate_raw(dynamic_xml_deflate, 4096).expect("dynamic Huffman inflate"),
            expected_xml.as_bytes()
        );

        // Zip-bomb cap check
        assert!(inflate_raw(&rep_hello, 8).is_err());
    }

    #[test]
    fn zlib_data_needs_a_right_header_and_checksum() {
        // Valid RFC 1950 zlib stream wrapping fixed-Huffman "hello"
        let mut z = vec![0x78u8, 0x9C];
        z.extend_from_slice(&[0xCB, 0x48, 0xCD, 0xC9, 0xC9, 0x07, 0x00]);
        z.extend_from_slice(&adler32(b"hello").to_be_bytes());
        assert_eq!(inflate_zlib(&z, 64).expect("valid zlib"), b"hello");

        // Corrupted Adler-32 trailer must fail cleanly
        let mut bad = z.clone();
        *bad.last_mut().unwrap() ^= 0xFF;
        assert!(inflate_zlib(&bad, 64).is_err());
    }
}
