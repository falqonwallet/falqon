#[path = "../programs/falqon-vault/src/protocol.rs"]
mod protocol;

use protocol::{can_close, initial_nonce, Withdrawal, CLOSE_VAULT, WITHDRAW_SOL};

#[test]
fn golden_token_intent() {
    let request = Withdrawal { amount: 1_000_000, nonce: 256, expires: 777, reimbursement: 2_049_280 };
    let actual: String = request
        .token_intent(&[17; 32], &[34; 32], &[51; 32], &[68; 32], &[85; 32], &[102; 32])
        .iter()
        .map(|value| format!("{value:02x}"))
        .collect();
    assert_eq!(actual, include_str!("fixtures/token-withdrawal-v2.hex").trim());
}

#[test]
fn golden_intents() {
    let raw = [
        0x40, 0x42, 0x0f, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 9, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ];
    let parsed = Withdrawal::from_wire(&raw).unwrap();
    for (instruction, fixture) in [
        (WITHDRAW_SOL, include_str!("fixtures/withdrawal-v2.hex")),
        (CLOSE_VAULT, include_str!("fixtures/close-vault-v2.hex")),
    ] {
        let actual: String = parsed
            .intent(
                instruction,
                &[17; 32],
                &[34; 32],
                &[51; 32],
                &[68; 32],
            )
            .iter()
            .map(|value| format!("{value:02x}"))
            .collect();
        assert_eq!(actual, fixture.trim());
    }
    assert!(Withdrawal::from_wire(&raw[..31]).is_none());
    assert!(Withdrawal::from_wire(&[0; 33]).is_none());
    let mut costly = raw;
    costly[24..32].copy_from_slice(&2_500_001u64.to_le_bytes());
    assert!(Withdrawal::from_wire(&costly).is_none(), "reimbursement above the cap");
    let mut paid = raw;
    paid[24..32].copy_from_slice(&5_000u64.to_le_bytes());
    let intent = Withdrawal::from_wire(&paid).unwrap().intent(WITHDRAW_SOL, &[17; 32], &[34; 32], &[51; 32], &[68; 32]);
    assert_eq!(intent[169], 1);
    assert_eq!(u64::from_le_bytes(intent[170..178].try_into().unwrap()), 5_000);
}

#[test]
fn bounds_and_replay() {
    let valid = Withdrawal {
        amount: 1,
        nonce: 7,
        expires: 100,
        reimbursement: 0,
    };
    assert!(valid.is_valid(7, 100));
    assert_eq!(valid.next_nonce(), Some(8));
    assert!(!valid.is_valid(8, 100));
    assert!(!valid.is_valid(7, 101));
    assert!(!Withdrawal {
        expires: 551,
        ..valid
    }
    .is_valid(7, 100));
    assert!(!Withdrawal { amount: 0, ..valid }.is_valid(7, 100));
    assert_eq!(
        Withdrawal {
            nonce: u64::MAX,
            ..valid
        }
        .next_nonce(),
        None
    );
}

#[test]
fn reopened_vault_has_a_new_nonce_generation() {
    let original = initial_nonce(66).unwrap();
    let recreated = initial_nonce(67).unwrap();
    let request = Withdrawal {
        amount: 10,
        nonce: original,
        expires: 100,
        reimbursement: 0,
    };
    assert!(request.is_valid(original, 67));
    assert!(!request.is_valid(recreated, 67));
    assert!(!can_close(original, 66));
    assert!(can_close(original, 67));
    let exhausted = Withdrawal {
        nonce: recreated - 1,
        ..request
    };
    assert_eq!(exhausted.next_nonce(), None);
    assert!(can_close(exhausted.nonce, 67));
    assert!(initial_nonce(u64::MAX).is_none());
}
