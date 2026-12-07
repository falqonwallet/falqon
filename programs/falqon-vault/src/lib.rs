mod core_nft;
mod protocol;
mod swap;

use protocol::{
    can_close, initial_nonce, Withdrawal, CLOSE_VAULT, MAX_REIMBURSEMENT, MAX_TOKEN_REIMBURSEMENT,
    WIRE_FIELDS, WITHDRAW_SOL, WITHDRAW_TOKEN,
};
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
        Some((&WITHDRAW_TOKEN, wire)) => move_token(program, accounts, wire),
        Some((&protocol::SWAP, wire)) => swap::swap(program, accounts, wire),
        Some((&protocol::SYNC_NOOP, [])) => Ok(()),
        Some((&protocol::CORE_TRANSFER, wire)) => core_nft::transfer(program, accounts, wire),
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
    if request.reimbursement > MAX_REIMBURSEMENT {
        return Err(ProgramError::InvalidInstructionData);
    }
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

// ---------------------------------------------------------------- SPL tokens (Token and Token-2022)

const TOKEN_PROGRAM: Pubkey = solana_program::pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN_2022_PROGRAM: Pubkey = solana_program::pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const ASSOCIATED_TOKEN_PROGRAM: Pubkey = solana_program::pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const TOKEN_ACCOUNT_LEN: usize = 165;
const MINT_LEN: usize = 82;
const TRANSFER_CHECKED: u8 = 12;

fn associated_token_address(owner: &Pubkey, token_program: &Pubkey, mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[owner.as_ref(), token_program.as_ref(), mint.as_ref()],
        &ASSOCIATED_TOKEN_PROGRAM,
    )
    .0
}

/// Base token-account layout shared by Token and Token-2022: mint [0..32], owner [32..64].
fn token_account_matches(account: &AccountInfo, token_program: &Pubkey, mint: &Pubkey, owner: &Pubkey) -> bool {
    if account.owner != token_program {
        return false;
    }
    let Ok(data) = account.try_borrow_data() else { return false };
    data.len() >= TOKEN_ACCOUNT_LEN && &data[..32] == mint.as_ref() && &data[32..64] == owner.as_ref()
}

/// Falcon-authorized SPL transfer out of the vault's canonical associated token account.
/// Accounts: vault (w), source ATA (w), mint, destination ATA (w), recipient wallet, token program, fee payer (w, s).
#[inline(never)]
fn move_token(program: &Pubkey, accounts: &[AccountInfo], wire: &[u8]) -> ProgramResult {
    let [vault, source, mint, destination, recipient, token_program, fee_payer] = accounts else {
        return Err(ProgramError::InvalidArgument);
    };
    if vault.owner != program
        || !vault.is_writable
        || !source.is_writable
        || !destination.is_writable
        || !fee_payer.is_signer
        || !fee_payer.is_writable
        || fee_payer.key == vault.key
        || recipient.key == vault.key
        || (token_program.key != &TOKEN_PROGRAM && token_program.key != &TOKEN_2022_PROGRAM)
        || mint.owner != token_program.key
        || wire.len() != WIRE_FIELDS + FALCON_512_SIGNATURE_LEN
    {
        return Err(ProgramError::InvalidArgument);
    }
    let request = Withdrawal::from_wire(&wire[..WIRE_FIELDS]).ok_or(ProgramError::InvalidInstructionData)?;
    if request.reimbursement == 0 || request.reimbursement > MAX_TOKEN_REIMBURSEMENT {
        return Err(ProgramError::InvalidInstructionData);
    }
    // Only canonical associated token accounts: the vault's own as source, the recipient wallet's as destination.
    if source.key != &associated_token_address(vault.key, token_program.key, mint.key)
        || destination.key != &associated_token_address(recipient.key, token_program.key, mint.key)
        || !token_account_matches(source, token_program.key, mint.key, vault.key)
        || !token_account_matches(destination, token_program.key, mint.key, recipient.key)
    {
        return Err(ProgramError::InvalidAccountData);
    }
    let decimals = {
        let data = mint.try_borrow_data()?;
        if data.len() < MINT_LEN {
            return Err(ProgramError::InvalidAccountData);
        }
        data[44]
    };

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
    if !request.is_valid(nonce, Clock::get()?.slot) {
        return Err(ProgramError::Custom(1));
    }
    let rent_reserve = Rent::get()?.minimum_balance(VAULT_LEN);
    let remaining = vault
        .lamports()
        .checked_sub(request.reimbursement)
        .filter(|balance| *balance >= rent_reserve)
        .ok_or(ProgramError::InsufficientFunds)?;
    let paid = fee_payer
        .lamports()
        .checked_add(request.reimbursement)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    let key: &Falcon512PreparedPubkey = Falcon512PreparedPubkey::try_from_slice(&state[KEY_OFFSET..])
        .map_err(|_| ProgramError::InvalidAccountData)?;
    let signature = Falcon512Signature::try_from_slice(&wire[WIRE_FIELDS..])
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    let intent = request.token_intent(
        DOMAIN,
        &program.to_bytes(),
        &vault.key.to_bytes(),
        &recipient.key.to_bytes(),
        &mint.key.to_bytes(),
        &token_program.key.to_bytes(),
    );
    if !signature.verify_with_prepared(&intent, key) {
        return Err(ProgramError::Custom(2));
    }
    let next = request.next_nonce().ok_or(ProgramError::ArithmeticOverflow)?;
    drop(state);

    // Move the tokens first (the vault signs as the PDA authority), then consume the nonce and repay the fee payer.
    let mut data = Vec::with_capacity(10);
    data.push(TRANSFER_CHECKED);
    data.extend_from_slice(&request.amount.to_le_bytes());
    data.push(decimals);
    let transfer = solana_program::instruction::Instruction {
        program_id: *token_program.key,
        accounts: vec![
            solana_program::instruction::AccountMeta::new(*source.key, false),
            solana_program::instruction::AccountMeta::new_readonly(*mint.key, false),
            solana_program::instruction::AccountMeta::new(*destination.key, false),
            solana_program::instruction::AccountMeta::new_readonly(*vault.key, true),
        ],
        data,
    };
    let bump_seed = [bump];
    invoke_signed(
        &transfer,
        &[source.clone(), mint.clone(), destination.clone(), vault.clone(), token_program.clone()],
        &[&[SEED, &fingerprint, &bump_seed]],
    )?;
    vault.try_borrow_mut_data()?[8..16].copy_from_slice(&next.to_le_bytes());
    **vault.try_borrow_mut_lamports()? = remaining;
    **fee_payer.try_borrow_mut_lamports()? = paid;
    Ok(())
}
