//! The program's heap allocator: Solana's bump allocator, except that freeing the most recent block gives it back.
//!
//! Why: the default allocator (`solana_program_entrypoint::BumpAllocator`, installed by `entrypoint!` unless the
//! `custom-heap` feature is on) never frees: "I'm a bump allocator, I don't free". The fight engine keeps a fight's
//! whole state in one zeroed heap block (`combat::simulate_event`, 7,448 B), dropped when the fight ends, so every
//! fight in one instruction used another 7,448 B of the 32 KiB heap for good. The guided run's training fight
//! simulates up to 8 tries and then the fight (9 in all): if the first 4 tries were lost, the 5th allocation failed
//! (`combat.rs` `assert!(!p.is_null())`), the VRF callback panicked on every retry and the run was stuck.
//!
//! The fix: a block freed while it is still the lowest allocated one (the last allocation, nothing allocated after
//! it) moves the bump pointer back over it. A fight's state is such a block (the engine allocates nothing during a
//! fight), so 9 fights in a row use the space of one. Any other free is ignored, exactly as before, so nothing that is
//! still alive can ever be handed out again. Same region, same layout of the region's first word, same downward bump
//! and alignment as the default; the only addition is a second header word that keeps the lowest point reached
//! (`peak`), for measurements. No fight code changes: results are the same bit for bit.
// `target_os = "solana"` is the SBF target (cargo-build-sbf); the host's check-cfg list does not know it
#![allow(unexpected_cfgs)]
use core::alloc::{GlobalAlloc, Layout};
use core::ptr::null_mut;

/// solana_program_entrypoint::HEAP_START_ADDRESS / HEAP_LENGTH (the default heap; a larger heap frame is not used)
pub const HEAP_START: usize = 0x3_0000_0000;
pub const HEAP_LEN: usize = 32 * 1024;
/// the region's first two words: the bump position (0 = not used yet) and the lowest position reached
const HEADER: usize = 2 * core::mem::size_of::<usize>();

/// A downward bump allocator over `[start, start + len)` that takes back the most recent block when it is freed.
/// The region's first word is the position, the second the lowest position reached.
pub struct RewindBump {
    pub start: usize,
    pub len: usize,
}

impl RewindBump {
    /// bytes in use at the deepest point so far (headers included), 0 before the first allocation
    ///
    /// # Safety
    /// `start` must point at the allocator's region.
    pub unsafe fn peak(&self) -> usize {
        let low = *(self.start as *const usize).add(1);
        if low == 0 { 0 } else { self.start + self.len - low }
    }
    /// bytes in use now (headers included)
    ///
    /// # Safety
    /// `start` must point at the allocator's region.
    pub unsafe fn used(&self) -> usize {
        let pos = *(self.start as *const usize);
        if pos == 0 { 0 } else { self.start + self.len - pos }
    }
}

unsafe impl GlobalAlloc for RewindBump {
    #[inline]
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let pos_ptr = self.start as *mut usize;
        let mut pos = *pos_ptr;
        if pos == 0 {
            pos = self.start + self.len;
        }
        pos = pos.saturating_sub(layout.size());
        pos &= !(layout.align().wrapping_sub(1));
        if pos < self.start + HEADER {
            return null_mut();
        }
        *pos_ptr = pos;
        let low = pos_ptr.add(1);
        if *low == 0 || pos < *low {
            *low = pos;
        }
        pos as *mut u8
    }
    #[inline]
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        let pos_ptr = self.start as *mut usize;
        // the most recent block (the lowest one): back over it; its alignment padding above it is not reclaimed,
        // which only wastes a few bytes. Any other block: kept, as the default allocator keeps every block.
        if ptr as usize == *pos_ptr {
            *pos_ptr = ptr as usize + layout.size();
        }
    }
}

#[cfg(all(target_os = "solana", feature = "custom-heap", not(feature = "no-entrypoint")))]
#[global_allocator]
static ALLOCATOR: RewindBump = RewindBump { start: HEAP_START, len: HEAP_LEN };

/// the heap's deepest point in this instruction so far, in bytes (0 off chain)
pub fn peak() -> usize {
    #[cfg(all(target_os = "solana", feature = "custom-heap", not(feature = "no-entrypoint")))]
    {
        unsafe { ALLOCATOR.peak() }
    }
    #[cfg(not(all(target_os = "solana", feature = "custom-heap", not(feature = "no-entrypoint"))))]
    {
        0
    }
}
