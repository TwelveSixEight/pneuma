// The one loop that has to be fast: his words (one vector) against every idea in the Bible (about 167,000), keeping the
// best of each verse. Built to public/vendor/meaning/scan.wasm (see tools/build_ideas.py for the command).
#![no_std]
use core::arch::wasm32::*;
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { loop {} }

/// q: D i8; vecs: n × D i8; scales, talk: n f32 (talk: how near the idea is to any ordinary talk, taken off); qs: the
/// query's scale; own: n u16 (the verse); best: f32 per verse, set by the caller
#[unsafe(no_mangle)]
#[target_feature(enable = "simd128")]
pub unsafe extern "C" fn scan(q: *const i8, vecs: *const i8, scales: *const f32, talk: *const f32, qs: f32, own: *const u16, n: usize, d: usize, best: *mut f32) {
    unsafe {
        for i in 0..n {
            let v = vecs.add(i * d);
            let mut sum = i32x4_splat(0);
            let mut k = 0;
            while k < d {
                let (a, b) = (v128_load(q.add(k) as *const v128), v128_load(v.add(k) as *const v128));
                sum = i32x4_add(sum, i32x4_add(i32x4_extadd_pairwise_i16x8(i16x8_extmul_low_i8x16(a, b)), i32x4_extadd_pairwise_i16x8(i16x8_extmul_high_i8x16(a, b))));
                k += 16;
            }
            let s = (i32x4_extract_lane::<0>(sum) + i32x4_extract_lane::<1>(sum) + i32x4_extract_lane::<2>(sum) + i32x4_extract_lane::<3>(sum)) as f32 * *scales.add(i) * qs - *talk.add(i);
            let to = best.add(*own.add(i) as usize);
            if s > *to { *to = s; }
        }
    }
}
