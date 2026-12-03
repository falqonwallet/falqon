mod protocol;

use protocol::{can_close, initial_nonce, Withdrawal, CLOSE_VAULT, WIRE_FIELDS, WITHDRAW_SOL};
use solana_falcon512::{
    Falcon512PreparedPubkey, Falcon512Pubkey, Falcon512Signature, FALCON_512_PREPARED_PUBKEY_LEN,
    FALCON_512_PUBKEY_LEN, FALCON_512_SIGNATURE_LEN,
};
#[allow(deprecated)]
use solana_program::{
    account_info::AccountInfo,
    clock::Clock,
    entrypoint,
    entrypoint::ProgramResult,
    hash::hash,
    program::{invoke, invoke_signed},
    program_error::ProgramError,
    pubkey::Pubkey,
    rent::Rent,
    system_instruction, system_program,
    sysvar::Sysvar,
};

const DOMAIN: &[u8; 32] = include_bytes!(concat!(env!("OUT_DIR"), "/deployment.bin"));
const SEED: &[u8] = b"falqon-v1";
const MAGIC: &[u8; 8] = b"FALQON02";
const KEY_OFFSET: usize = 80;
const VAULT_LEN: usize = KEY_OFFSET + FALCON_512_PREPARED_PUBKEY_LEN;
const INITIALIZE: u8 = 0;

entrypoint!(process_instruction);

solana_security_txt::security_txt! {
    name: "Falqon Vault",
    project_url: "https://falqonwallet.com",
    contacts: "link:https://github.com/falqonwallet/falqon/security/advisories/new",
    policy: "https://github.com/falqonwallet/falqon/blob/main/SECURITY.md",
    source_code: "https://github.com/falqonwallet/falqon",
    preferred_languages: "en"
}

pub fn process_instruction(
    program: &Pubkey,
    accounts: &[AccountInfo],
    data: &[u8],
) -> ProgramResult {
    if *DOMAIN == [0; 32] {
        return Err(ProgramError::InvalidArgument);
    }
    match data.split_first() {
        Some((&INITIALIZE, wire)) => initialize(program, accounts, wire),
        Some((&instruction, wire)) if matches!(instruction, WITHDRAW_SOL | CLOSE_VAULT) => {
            move_sol(program, accounts, wire, instruction)
        }
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

#[inline(never)]
fn initialize(program: &Pubkey, accounts: &[AccountInfo], wire: &[u8]) -> ProgramResult {
    let [payer, vault, system] = accounts else {
        return Err(ProgramError::InvalidArgument);
    };
    if !payer.is_signer
        || !payer.is_writable
        || !vault.is_writable
        || system.key != &system_program::ID
        || (vault.owner != &system_program::ID && vault.owner != program)
        || vault.executable
        || !vault.try_data_is_empty()?
        || wire.len() != FALCON_512_PUBKEY_LEN
    {
        return Err(ProgramError::InvalidArgument);
    }
    let fingerprint = hash(wire).to_bytes();
    let (expected, bump) = Pubkey::find_program_address(&[SEED, &fingerprint], program);
    if vault.key != &expected {
        return Err(ProgramError::InvalidSeeds);
    }
    let public_key: &Falcon512Pubkey =
        Falcon512Pubkey::try_from_slice(wire).map_err(|_| ProgramError::InvalidInstructionData)?;
    let prepared = public_key
        .try_prepare_pubkey()
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    let nonce = initial_nonce(Clock::get()?.slot).ok_or(ProgramError::ArithmeticOverflow)?;

    let rent_shortfall = Rent::get()?
        .minimum_balance(VAULT_LEN)
        .saturating_sub(vault.lamports());
    if rent_shortfall > 0 {
        invoke(
            &system_instruction::transfer(payer.key, vault.key, rent_shortfall),
            &[payer.clone(), vault.clone(), system.clone()],
        )?;
    }
    if vault.owner == &system_program::ID {
        let bump_seed = [bump];
        let seeds: &[&[u8]] = &[SEED, &fingerprint, &bump_seed];
        invoke_signed(
            &system_instruction::allocate(vault.key, VAULT_LEN as u64),
            &[vault.clone(), system.clone()],
            &[seeds],
        )?;
        invoke_signed(
            &system_instruction::assign(vault.key, program),
            &[vault.clone(), system.clone()],
            &[seeds],
        )?;
    } else {
        // A closed PDA can be credited again within the same transaction.
        // Its empty account can be reinitialized with the same key binding.
        vault.resize(VAULT_LEN)?;
    }

    let mut state = vault.try_borrow_mut_data()?;
    state[..8].copy_from_slice(MAGIC);
    state[8..16].copy_from_slice(&nonce.to_le_bytes());
    state[16..48].copy_from_slice(&fingerprint);
    state[48..80].copy_from_slice(DOMAIN);
    state[KEY_OFFSET..].copy_from_slice(prepared.as_bytes());
    Ok(())
}

#[inline(never)]
fn move_sol(
    program: &Pubkey,
    accounts: &[AccountInfo],
    wire: &[u8],
    instruction: u8,
) -> ProgramResult {
    let (vault, recipient, fee_payer) = match accounts {
        [vault, recipient] => (vault, recipient, None),
        [vault, recipient, payer] => (vault, recipient, Some(payer)),
        _ => return Err(ProgramError::InvalidArgument),
    };
    if vault.owner != program
        || !vault.is_writable
        || !recipient.is_writable
        || recipient.executable
        || vault.key == recipient.key
        || wire.len() != WIRE_FIELDS + FALCON_512_SIGNATURE_LEN
    {
        return Err(ProgramError::InvalidArgument);
    }
    let request = Withdrawal::from_wire(&wire[..WIRE_FIELDS]).ok_or(ProgramError::InvalidInstructionData)?;
    // A reimbursement is paid only to a signing, writable third account (the relayer's fee payer),
    // and only when the Falcon-signed intent says so. No reimbursement means exactly two accounts.
    match (fee_payer, request.reimbursement) {
        (None, 0) => {}
        (Some(payer), reimbursement)
            if reimbursement > 0
                && payer.is_signer
                && payer.is_writable
                && payer.key != vault.key
                && payer.key != recipient.key => {}
        _ => return Err(ProgramError::InvalidArgument),
    }
    let state = vault.try_borrow_data()?;
    if state.len() != VAULT_LEN || &state[..8] != MAGIC || &state[48..80] != DOMAIN {
        return Err(ProgramError::InvalidAccountData);
    }
    let expected = Pubkey::find_program_address(&[SEED, &state[16..48]], program).0;
    if vault.key != &expected {
        return Err(ProgramError::InvalidSeeds);
    }
    let nonce = u64::from_le_bytes(state[8..16].try_into().unwrap());
    let slot = Clock::get()?.slot;
    if !request.is_valid(nonce, slot) {
        return Err(ProgramError::Custom(1));
    }
    let balance = vault.lamports();
    let closing = instruction == CLOSE_VAULT;
    let (amount, remaining) = if closing {
        if !can_close(nonce, slot) {
            return Err(ProgramError::Custom(3));
        }
        // On close, the signed amount is a minimum. New credits go to the
        // same signed recipient and cannot invalidate an otherwise valid exit.
        let payout = balance
            .checked_sub(request.reimbursement)
            .filter(|payout| *payout >= request.amount)
            .ok_or(ProgramError::InsufficientFunds)?;
        (payout, 0)
    } else {
        let rent_reserve = Rent::get()?.minimum_balance(VAULT_LEN);
        let remaining = request
            .amount
            .checked_add(request.reimbursement)
            .and_then(|debit| balance.checked_sub(debit))
            .filter(|balance| *balance >= rent_reserve)
            .ok_or(ProgramError::InsufficientFunds)?;
        (request.amount, remaining)
    };
    let credited = recipient
        .lamports()
        .checked_add(amount)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    let key: &Falcon512PreparedPubkey =
        Falcon512PreparedPubkey::try_from_slice(&state[KEY_OFFSET..])
            .map_err(|_| ProgramError::InvalidAccountData)?;
    let signature = Falcon512Signature::try_from_slice(&wire[WIRE_FIELDS..])
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    let intent = request.intent(
        instruction,
        DOMAIN,
        &program.to_bytes(),
        &vault.key.to_bytes(),
        &recipient.key.to_bytes(),
    );
    if !signature.verify_with_prepared(&intent, key) {
        return Err(ProgramError::Custom(2));
    }
    drop(state);
    if closing {
        vault.resize(0)?;
    } else {
        let next = request
            .next_nonce()
            .ok_or(ProgramError::ArithmeticOverflow)?;
        vault.try_borrow_mut_data()?[8..16].copy_from_slice(&next.to_le_bytes());
    }
    **vault.try_borrow_mut_lamports()? = remaining;
    **recipient.try_borrow_mut_lamports()? = credited;
    if let Some(payer) = fee_payer {
        let paid = payer
            .lamports()
            .checked_add(request.reimbursement)
            .ok_or(ProgramError::ArithmeticOverflow)?;
        **payer.try_borrow_mut_lamports()? = paid;
    }
    Ok(())
}
