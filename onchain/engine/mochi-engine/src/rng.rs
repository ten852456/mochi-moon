//! mulberry32, bit-identical to arena-game-jj/src/sim/rng.ts. `int(n)` = floor(next() × n) computed exactly
//! as (v × n) >> 32 (v / 2^32 is exact in a double, so the two are equal).
pub struct Rng {
    s: u32,
}

impl Rng {
    pub fn new(seed: u32) -> Self {
        Rng { s: seed }
    }
    #[inline(always)]
    pub fn next_u32(&mut self) -> u32 {
        self.s = self.s.wrapping_add(0x6d2b_79f5);
        let mut t = self.s;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        t ^ (t >> 14)
    }
    #[inline(always)]
    pub fn int(&mut self, n: u32) -> u32 {
        ((self.next_u32() as u64 * n as u64) >> 32) as u32
    }
}

/// rng.ts hashSeed: FNV-1a over the parts joined with '|' (numbers in decimal). Build it part by part:
/// `Fnv::new().s("tower-mods").n(season).n(day).get()` = hashSeed('tower-mods', season, day).
pub struct Fnv {
    h: u32,
    first: bool,
}
impl Default for Fnv {
    fn default() -> Self {
        Self::new()
    }
}
impl Fnv {
    pub fn new() -> Self {
        Fnv { h: 0x811c_9dc5, first: true }
    }
    fn byte(&mut self, b: u8) {
        self.h ^= b as u32;
        self.h = self.h.wrapping_mul(0x0100_0193);
    }
    fn sep(&mut self) {
        if !self.first {
            self.byte(b'|');
        }
        self.first = false;
    }
    /// a string part (ASCII)
    pub fn s(mut self, x: &str) -> Self {
        self.sep();
        for &b in x.as_bytes() {
            self.byte(b);
        }
        self
    }
    /// a whole-number part (non-negative)
    pub fn n(mut self, x: u64) -> Self {
        self.sep();
        let mut buf = [0u8; 20];
        let mut i = buf.len();
        let mut v = x;
        loop {
            i -= 1;
            buf[i] = b'0' + (v % 10) as u8;
            v /= 10;
            if v == 0 {
                break;
            }
        }
        for &b in &buf[i..] {
            self.byte(b);
        }
        self
    }
    pub fn get(&self) -> u32 {
        self.h
    }
}
