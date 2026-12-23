//! Payroll periods as `YYYYMM`.

pub fn is_valid(p: u32) -> bool {
    let year = p / 100;
    let month = p % 100;
    (2000..=9999).contains(&year) && (1..=12).contains(&month)
}

/// The calendar month after `p`. `p` must be valid.
pub fn next(p: u32) -> u32 {
    if p % 100 == 12 {
        (p / 100 + 1) * 100 + 1
    } else {
        p + 1
    }
}

/// The calendar month before `p`. `p` must be valid.
pub fn prev(p: u32) -> u32 {
    if p % 100 == 1 {
        (p / 100 - 1) * 100 + 12
    } else {
        p - 1
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validity() {
        assert!(is_valid(202612));
        assert!(is_valid(200001));
        assert!(!is_valid(202600));
        assert!(!is_valid(202613));
        assert!(!is_valid(199912));
        assert!(!is_valid(0));
        assert!(!is_valid(1_000_001));
    }

    #[test]
    fn next_and_prev() {
        assert_eq!(next(202612), 202701);
        assert_eq!(next(202601), 202602);
        assert_eq!(prev(202701), 202612);
        assert_eq!(prev(202602), 202601);
        for p in [200001, 202606, 202612, 999911] {
            assert_eq!(prev(next(p)), p);
        }
    }
}
