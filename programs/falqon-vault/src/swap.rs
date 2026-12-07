//! Falcon-authorized swap from the vault through Jupiter (instruction 4).
//!
//! Wire: fields (40 B: amount, min_out, nonce, expires, reimbursement) | route_len u8 | route data |
//!       Falcon-512 signature (666 B). Route metas: every route account in order; the vault is the only signer and
//!       writability comes from the transaction (both bound by the route hash over keys and data).
//! Accounts: vault (w), fee payer (s, w), input mint, output mint, vault input ATA (w), vault output ATA (w),
//!           input token program, output token program, Jupiter program, this program (for the no-op self-CPI),
//!           then the route accounts in order.
//!
//! The signature binds the swap terms and SHA-256 of the route (each account's key and flags, then the data),
//! so neither the relayer nor anyone else can change the route, amounts or slippage. After the CPI the program
//! checks the actual balance changes: input spent ≤ amount, output received ≥ min_out, vault lamports untouched.

use super::*;
use crate::protocol::{SwapRequest, MAX_SWAP_REIMBURSEMENT, SWAP_FIELDS};
use solana_program::{
    hash::hashv,
    instruction::{AccountMeta, Instruction},
};

const JUPITER: Pubkey = solana_program::pubkey!("JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4");
const NATIVE_MINT: Pubkey = solana_program::pubkey!("So11111111111111111111111111111111111111112");
const SYNC_NATIVE: u8 = 17;
const CLOSE_ACCOUNT: u8 = 9;
const HEAD: usize = 10;

fn token_balance(account: &AccountInfo) -> Result<u64, ProgramError> {
    let data = account.try_borrow_data()?;
    if data.len() < TOKEN_ACCOUNT_LEN {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(u64::from_le_bytes(data[64..72].try_into().unwrap()))
}

#[inline(never)]
pub fn swap(program: &Pubkey, accounts: &[AccountInfo], wire: &[u8]) -> ProgramResult {
    if accounts.len() < HEAD {
        return Err(ProgramError::NotEnoughAccountKeys);
    }
    let (head, route) = accounts.split_at(HEAD);
    let [vault, fee_payer, input_mint, output_mint, input_ata, output_ata, input_program, output_program, jupiter, this_program] = head else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };

    // ---- Parse the wire.
    if wire.len() < SWAP_FIELDS + 1 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let request = SwapRequest::from_wire(&wire[..SWAP_FIELDS]).ok_or(ProgramError::InvalidInstructionData)?;
    let route_len = wire[SWAP_FIELDS] as usize;
    let mut at = SWAP_FIELDS + 1;
    let route_data = wire.get(at..at + route_len).ok_or(ProgramError::InvalidInstructionData)?;
    at += route_len;
    if wire.len() != at + FALCON_512_SIGNATURE_LEN || route.is_empty() {
        return Err(ProgramError::InvalidInstructionData);
    }
    let signature_bytes = &wire[at..];

    // ---- Account checks.
    let token = |p: &Pubkey| p == &TOKEN_PROGRAM || p == &TOKEN_2022_PROGRAM;
    if vault.owner != program
        || !vault.is_writable
        || !fee_payer.is_signer
        || !fee_payer.is_writable
        || fee_payer.key == vault.key
        || jupiter.key != &JUPITER
        || this_program.key != program
        || !token(input_program.key)
        || !token(output_program.key)
        || input_mint.owner != input_program.key
        || output_mint.owner != output_program.key
        || input_mint.key == output_mint.key
        || !input_ata.is_writable
        || !output_ata.is_writable
        || input_ata.key != &associated_token_address(vault.key, input_program.key, input_mint.key)
        || output_ata.key != &associated_token_address(vault.key, output_program.key, output_mint.key)
        || !token_account_matches(input_ata, input_program.key, input_mint.key, vault.key)
        || !token_account_matches(output_ata, output_program.key, output_mint.key, vault.key)
    {
        return Err(ProgramError::InvalidArgument);
    }
    if request.reimbursement > MAX_SWAP_REIMBURSEMENT {
        return Err(ProgramError::InvalidInstructionData);
    }
    // The route may only touch the two vault token accounts named above, never another vault token account.
    for account in route {
        if token(account.owner) {
            let data = account.try_borrow_data()?;
            if data.len() >= TOKEN_ACCOUNT_LEN
                && &data[32..64] == vault.key.as_ref()
                && account.key != input_ata.key
                && account.key != output_ata.key
            {
                return Err(ProgramError::InvalidAccountData);
            }
        }
    }

    // ---- Vault state, nonce and Falcon verification over the exact route.
    let state = vault.try_borrow_data()?;
    if state.len() != VAULT_LEN || &state[..8] != MAGIC || &state[48..80] != DOMAIN {
        return Err(ProgramError::InvalidAccountData);
    }
    let fingerprint: [u8; 32] = state[16..48].try_into().unwrap();
    let (expected, bump) = Pubkey::find_program_address(&[SEED, &fingerprint], program);
    if vault.key != &expected {
        return Err(ProgramError::InvalidSeeds);
    }
    let nonce = u64::from_le_bytes(state[8..16].try_into().unwrap());
    let withdrawal = request.as_withdrawal();
    if !withdrawal.is_valid(nonce, Clock::get()?.slot) {
        return Err(ProgramError::Custom(1));
    }
    let mut parts: Vec<&[u8]> = Vec::with_capacity(route.len() + 1);
    for account in route {
        parts.push(account.key.as_ref());
    }
    parts.push(route_data);
    let route_hash = hashv(&parts).to_bytes();
    let key: &Falcon512PreparedPubkey =
        Falcon512PreparedPubkey::try_from_slice(&state[KEY_OFFSET..]).map_err(|_| ProgramError::InvalidAccountData)?;
    let signature = Falcon512Signature::try_from_slice(signature_bytes).map_err(|_| ProgramError::InvalidInstructionData)?;
    let intent = request.intent(
        DOMAIN,
        &program.to_bytes(),
        &vault.key.to_bytes(),
        &input_mint.key.to_bytes(),
        &output_mint.key.to_bytes(),
        &route_hash,
    );
    if !signature.verify_with_prepared(&intent, key) {
        return Err(ProgramError::Custom(2));
    }
    let next = withdrawal.next_nonce().ok_or(ProgramError::ArithmeticOverflow)?;
    drop(state);

    let bump_seed = [bump];
    let signer: &[&[u8]] = &[SEED, &fingerprint, &bump_seed];
    let rent_reserve = Rent::get()?.minimum_balance(VAULT_LEN);

    // ---- Wrap SOL: move lamports straight from the vault (owned by this program) into its wSOL account.
    if input_mint.key == &NATIVE_MINT {
        let left = vault
            .lamports()
            .checked_sub(request.amount)
            .filter(|l| *l >= rent_reserve)
            .ok_or(ProgramError::InsufficientFunds)?;
        **vault.try_borrow_mut_lamports()? = left;
        **input_ata.try_borrow_mut_lamports()? =
            input_ata.lamports().checked_add(request.amount).ok_or(ProgramError::ArithmeticOverflow)?;
        // Sync both sides of the manual lamport move with a no-op self-CPI that lists the vault and the wSOL
        // account, then sync the token amount (the token program accepts exactly one account for SyncNative).
        invoke(
            &Instruction {
                program_id: *program,
                accounts: vec![AccountMeta::new(*vault.key, false), AccountMeta::new(*input_ata.key, false)],
                data: vec![protocol::SYNC_NOOP],
            },
            &[vault.clone(), input_ata.clone(), this_program.clone()],
        )?;
        invoke(
            &Instruction { program_id: *input_program.key, accounts: vec![AccountMeta::new(*input_ata.key, false)], data: vec![SYNC_NATIVE] },
            &[input_ata.clone(), input_program.clone()],
        )?;
    }

    // ---- The swap: Jupiter only, with the vault signing as the PDA authority.
    let input_before = token_balance(input_ata)?;
    let output_before = token_balance(output_ata)?;
    let vault_lamports = vault.lamports();
    let metas = route
        .iter()
        .map(|account| AccountMeta { pubkey: *account.key, is_signer: account.key == vault.key, is_writable: account.is_writable })
        .collect();
    let mut infos: Vec<AccountInfo> = route.to_vec();
    infos.push(jupiter.clone());
    invoke_signed(&Instruction { program_id: JUPITER, accounts: metas, data: route_data.to_vec() }, &infos, &[signer])?;

    let spent = input_before.checked_sub(token_balance(input_ata)?).ok_or(ProgramError::Custom(3))?;
    let received = token_balance(output_ata)?.checked_sub(output_before).ok_or(ProgramError::Custom(3))?;
    if spent > request.amount || received < request.min_out || vault.lamports() != vault_lamports {
        return Err(ProgramError::Custom(3));
    }

    // ---- Unwrap: close any wSOL account back into the vault (returns leftover SOL and its rent).
    for (ata, mint, token_program) in [(input_ata, input_mint, input_program), (output_ata, output_mint, output_program)] {
        if mint.key == &NATIVE_MINT {
            invoke_signed(
                &Instruction {
                    program_id: *token_program.key,
                    accounts: vec![AccountMeta::new(*ata.key, false), AccountMeta::new(*vault.key, false), AccountMeta::new_readonly(*vault.key, true)],
                    data: vec![CLOSE_ACCOUNT],
                },
                &[ata.clone(), vault.clone(), token_program.clone()],
                &[signer],
            )?;
        }
    }

    // ---- Consume the nonce and repay the fee payer.
    vault.try_borrow_mut_data()?[8..16].copy_from_slice(&next.to_le_bytes());
    let remaining = vault
        .lamports()
        .checked_sub(request.reimbursement)
        .filter(|balance| *balance >= rent_reserve)
        .ok_or(ProgramError::InsufficientFunds)?;
    **vault.try_borrow_mut_lamports()? = remaining;
    **fee_payer.try_borrow_mut_lamports()? =
        fee_payer.lamports().checked_add(request.reimbursement).ok_or(ProgramError::ArithmeticOverflow)?;
    Ok(())
}
