//! The memory of the module. The allocator of the standard library is a twentieth of what a page downloads, and
//! it is made for programs of every kind. This module answers one question after the other.
//!
//! The free blocks are in one list, in the order of their places. Who needs memory gets the start of the first
//! block that is long enough. A block that comes back grows together with the free ones beside it.

use std::alloc::{GlobalAlloc, Layout};
use std::arch::wasm32::memory_grow;
use std::cell::UnsafeCell;
use std::ptr::null_mut;

const PAGE: usize = 1 << 16;
/// Every block starts at a multiple of this, and is as long as one.
const UNIT: usize = 16;

/// What a free block starts with.
#[derive(Clone, Copy)]
struct Free {
    size: usize,
    /// The place of the next one, or 0
    next: usize,
}

/// The start of the list, a block of no size.
pub struct Memory(UnsafeCell<Free>);

// SAFETY: the module has one thread.
unsafe impl Sync for Memory {}

/// Reads what is at the place of a free block, or at the start of the list.
fn read(place: usize) -> Free {
    // SAFETY: only places of this list come here. Nobody else has them, and each one has a `Free`.
    unsafe { *(place as *const Free) }
}

fn write(place: usize, free: Free) {
    // SAFETY: as in `read`, or a block that just came back. The smallest one has room for a `Free`.
    unsafe { *(place as *mut Free) = free }
}

const fn length(layout: Layout) -> usize {
    layout.size().next_multiple_of(UNIT)
}

impl Memory {
    pub const fn new() -> Self {
        Self(UnsafeCell::new(Free { size: 0, next: 0 }))
    }

    /// The first `size` of a free block, or 0 without one that is long enough.
    fn take(&self, size: usize) -> usize {
        let mut at = self.0.get() as usize;
        loop {
            let before = read(at);
            if before.next == 0 {
                return 0;
            }
            let block = read(before.next);
            if block.size >= size {
                let mut next = block.next;
                if block.size > size {
                    next = before.next + size;
                    write(next, Free { size: block.size - size, next: block.next });
                }
                write(at, Free { next, ..before });
                return before.next;
            }
            at = before.next;
        }
    }

    fn give(&self, place: usize, mut size: usize) {
        let mut at = self.0.get() as usize;
        let mut before = read(at);
        while before.next != 0 && before.next < place {
            at = before.next;
            before = read(at);
        }
        let mut next = before.next;
        if place + size == next {
            let after = read(next);
            (size, next) = (size + after.size, after.next);
        }
        if at + before.size == place {
            write(at, Free { size: before.size + size, next });
        } else {
            write(at, Free { next: place, ..before });
            write(place, Free { size, next });
        }
    }
}

// SAFETY: a block is in the list or belongs to one caller. It is as long as its layout and starts at a multiple of
// `UNIT`, and who asks for more than that gets nothing.
unsafe impl GlobalAlloc for Memory {
    #[inline(never)]
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let size = length(layout);
        if layout.align() > UNIT {
            return null_mut();
        }
        let block = self.take(size);
        if block > 0 {
            return block as *mut u8;
        }
        let pages = size.div_ceil(PAGE);
        let first = memory_grow::<0>(pages);
        if first == usize::MAX {
            return null_mut();
        }
        self.give(first * PAGE, pages * PAGE);
        self.take(size) as *mut u8
    }

    #[inline(never)]
    unsafe fn dealloc(&self, block: *mut u8, layout: Layout) {
        self.give(block as usize, length(layout));
    }
}
