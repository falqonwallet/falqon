pub const DOMAIN_PREFIX: &[u8; 14] = b"FALQON-INTENT\0";
pub const INTENT_SIZE: usize = 178;
pub const WITHDRAW_SOL: u8 = 1;
pub const CLOSE_VAULT: u8 = 2;
pub const WITHDRAW_TOKEN: u8 = 3;
pub const ASSET_TOKEN: u8 = 1;
pub const TOKEN_INTENT_SIZE: usize = INTENT_SIZE + 64;
pub const MAX_EXPIRY_SLOTS: u64 = 450;
/// Upper bound on the signed fee reimbursement for SOL withdrawals and closes (0.0001 SOL).
pub const MAX_REIMBURSEMENT: u64 = 100_000;
/// Token transfers may also repay the rent of a recipient token account the relayer created (~0.00204 SOL).
pub const MAX_TOKEN_REIMBURSEMENT: u64 = 2_500_000;
pub const WIRE_FIELDS: usize = 32;
pub const PROTOCOL_VERSION: u8 = 2;
const GENERATION_STRIDE: u64 = 1 << 24;

pub fn initial_nonce(slot: u64) -> Option<u64> {
    slot.checked_mul(GENERATION_STRIDE)
}

/// A vault can close only in a later slot than the one that started its nonce generation,
/// so a vault reinitialized after closing always starts a strictly higher generation.
pub fn can_close(nonce: u64, slot: u64) -> bool {
    slot > nonce / GENERATION_STRIDE
}

#[derive(Clone, Copy)]
pub struct Withdrawal {
    pub amount: u64,
    pub nonce: u64,
    pub expires: u64,
    /// Lamports paid from the vault to the signing fee payer. Zero means the fee payer is unpaid.
    pub reimbursement: u64,
}

impl Withdrawal {
    pub fn from_wire(data: &[u8]) -> Option<Self> {
        if data.len() != WIRE_FIELDS {
            return None;
        }
        let reimbursement = u64::from_le_bytes(data[24..32].try_into().ok()?);
        if reimbursement > MAX_TOKEN_REIMBURSEMENT {
            return None;
        }
        Some(Self {
            amount: u64::from_le_bytes(data[..8].try_into().ok()?),
            nonce: u64::from_le_bytes(data[8..16].try_into().ok()?),
            expires: u64::from_le_bytes(data[16..24].try_into().ok()?),
            reimbursement,
        })
    }

    pub fn is_valid(self, current_nonce: u64, slot: u64) -> bool {
        self.amount > 0
            && self.nonce == current_nonce
            && (slot..=slot.saturating_add(MAX_EXPIRY_SLOTS)).contains(&self.expires)
    }

    pub fn next_nonce(self) -> Option<u64> {
        self.nonce
            .checked_add(1)
            .filter(|next| *next / GENERATION_STRIDE == self.nonce / GENERATION_STRIDE)
    }

    pub fn intent(
        self,
        instruction: u8,
        domain: &[u8; 32],
        program: &[u8; 32],
        vault: &[u8; 32],
        recipient: &[u8; 32],
    ) -> [u8; INTENT_SIZE] {
        let mut bytes = [0; INTENT_SIZE];
        bytes[..14].copy_from_slice(DOMAIN_PREFIX);
        bytes[14] = PROTOCOL_VERSION;
        bytes[15] = instruction;
        bytes[16..48].copy_from_slice(domain);
        bytes[48..80].copy_from_slice(program);
        bytes[80..112].copy_from_slice(vault);
        bytes[112..144].copy_from_slice(recipient);
        bytes[145..153].copy_from_slice(&self.amount.to_le_bytes());
        bytes[153..161].copy_from_slice(&self.nonce.to_le_bytes());
        bytes[161..169].copy_from_slice(&self.expires.to_le_bytes());
        bytes[169] = u8::from(self.reimbursement > 0);
        bytes[170..178].copy_from_slice(&self.reimbursement.to_le_bytes());
        bytes
    }

    /// Token withdrawal intent: the 178-byte base with instruction 3 and asset type 1, followed by
    /// the mint and the token program, so a signature binds exactly one token on one token program.
    #[allow(clippy::too_many_arguments)]
    pub fn token_intent(
        self,
        domain: &[u8; 32],
        program: &[u8; 32],
        vault: &[u8; 32],
        recipient: &[u8; 32],
        mint: &[u8; 32],
        token_program: &[u8; 32],
    ) -> [u8; TOKEN_INTENT_SIZE] {
        let mut bytes = [0; TOKEN_INTENT_SIZE];
        bytes[..INTENT_SIZE].copy_from_slice(&self.intent(WITHDRAW_TOKEN, domain, program, vault, recipient));
        bytes[144] = ASSET_TOKEN;
        bytes[INTENT_SIZE..INTENT_SIZE + 32].copy_from_slice(mint);
        bytes[INTENT_SIZE + 32..].copy_from_slice(token_program);
        bytes
    }
}
