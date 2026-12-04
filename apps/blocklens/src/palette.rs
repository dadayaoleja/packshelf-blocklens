use std::cell::RefCell;

#[derive(Default)]
struct PaletteBuffer {
    input: Vec<u8>,
    output: Vec<u32>,
}

thread_local! {
    static BUFFER: RefCell<PaletteBuffer> = RefCell::new(PaletteBuffer::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn reserve_input(bytes: usize) -> *mut u8 {
    BUFFER.with_borrow_mut(|buffer| {
        buffer.input.resize(bytes, 0);
        buffer.input.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn decode_palette(bits: u32, start: usize, count: usize) -> *const u32 {
    if !(2..=32).contains(&bits) || count > 65_536 {
        return std::ptr::null();
    }

    BUFFER.with_borrow_mut(|buffer| {
        let Some(last_bit) = start.checked_add(count).and_then(|n| n.checked_mul(bits as usize)) else {
            return std::ptr::null();
        };
        if last_bit.div_ceil(64) > buffer.input.len() / 8 {
            return std::ptr::null();
        }

        buffer.output.clear();
        let mask = (1_u64 << bits) - 1;
        let mut next_index = usize::MAX;
        let mut word = 0;
        let mut following = 0;
        let get_word = |index: usize| {
            let at = index * 8;
            u64::from_be_bytes(buffer.input[at..at + 8].try_into().unwrap())
        };
        for index in start..start + count {
            let bit = index * bits as usize;
            let word_index = bit / 64;
            let shift = bit % 64;
            if word_index != next_index {
                word = get_word(word_index);
                following = if word_index + 1 < buffer.input.len() / 8 {
                    get_word(word_index + 1)
                } else {
                    0
                };
                next_index = word_index;
            }
            let mut value = word >> shift;
            if shift + bits as usize > 64 {
                value |= following << (64 - shift);
            }
            buffer.output.push((value & mask) as u32);
        }

        buffer.output.as_ptr()
    })
}
