//! Instruction 6: Falcon-authorized transfer of a Metaplex Core asset (`AssetV1`) owned by the vault.
//!
//! Accounts: vault (w), asset (w), collection (the asset's collection, or the Core program as "none"),
//! recipient, fee payer (s, w), Core program.
//! Wire: fields (32 B: amount = 1, nonce, expires, reimbursement) | Falcon-512 signature (666 B).
//!
//! The vault signs Core's `TransferV1` as the asset's owner (PDA). Checks before and after the CPI make sure that
//! exactly the signed asset moved to exactly the signed recipient and that the vault's lamports did not change.
//! Trust assumption: the Core program (`CoREENx…`) is upgradeable by Metaplex. In the source revision
//! reviewed (mpl-core 0d53d79), `TransferV1` on an `AssetV1` makes no CPI to other programs.

use super::*;
use crate::protocol::Withdrawal;
use solana_program::instruction::{AccountMeta, Instruction};

pub const MPL_CORE: Pubkey = solana_program::pubkey!("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");
const TRANSFER_V1: u8 = 14;
const KEY_ASSET_V1: u8 = 1;
const AUTHORITY_COLLECTION: u8 = 2;

/// Owner and (if any) collection of a Core `AssetV1` account.
fn read_asset(asset: &AccountInfo) -> Result<(Pubkey, Option<Pubkey>), ProgramError> {
    let data = asset.try_borrow_data()?;
    if data.len() < 34 || data[0] != KEY_ASSET_V1 {
        return Err(ProgramError::InvalidAccountData);
    }
    let owner = Pubkey::new_from_array(data[1..33].try_into().unwrap());
    let collection = if data[33] == AUTHORITY_COLLECTION {
        if data.len() < 66 {
            return Err(ProgramError::InvalidAccountData);
        }
        Some(Pubkey::new_from_array(data[34..66].try_into().unwrap()))
    } else {
        None
    };
    Ok((owner, collection))
}

#[inline(never)]
pub fn transfer(program: &Pubkey, accounts: &[AccountInfo], wire: &[u8]) -> ProgramResult {
    let [vault, asset, collection, recipient, fee_payer, core] = accounts else {
        return Err(ProgramError::InvalidArgument);
    };
    if vault.owner != program
        || !vault.is_writable
        || !asset.is_writable
        || asset.owner != &MPL_CORE
        || core.key != &MPL_CORE
        || !fee_payer.is_signer
        || !fee_payer.is_writable
        || fee_payer.key == vault.key
        || recipient.key == vault.key
        || recipient.key == asset.key
        || wire.len() != WIRE_FIELDS + FALCON_512_SIGNATURE_LEN
    {
        return Err(ProgramError::InvalidArgument);
    }
    let request = Withdrawal::from_wire(&wire[..WIRE_FIELDS]).ok_or(ProgramError::InvalidInstructionData)?;
    if request.amount != 1 || request.reimbursement == 0 || request.reimbursement > MAX_REIMBURSEMENT {
        return Err(ProgramError::InvalidInstructionData);
    }
    // The asset must be the vault's, and the collection account must be exactly the asset's collection (or "none").
    let (owner, asset_collection) = read_asset(asset)?;
    if owner != *vault.key {
        return Err(ProgramError::InvalidAccountData);
    }
    match asset_collection {
        Some(key) if collection.key == &key && collection.owner == &MPL_CORE => {}
        None if collection.key == &MPL_CORE => {}
        _ => return Err(ProgramError::InvalidAccountData),
    }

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
    let before = vault.lamports();
    let remaining = before
        .checked_sub(request.reimbursement)
        .filter(|balance| *balance >= rent_reserve)
        .ok_or(ProgramError::InsufficientFunds)?;
    let key: &Falcon512PreparedPubkey = Falcon512PreparedPubkey::try_from_slice(&state[KEY_OFFSET..])
        .map_err(|_| ProgramError::InvalidAccountData)?;
    let signature = Falcon512Signature::try_from_slice(&wire[WIRE_FIELDS..])
        .map_err(|_| ProgramError::InvalidInstructionData)?;
    let intent = request.core_intent(
        DOMAIN,
        &program.to_bytes(),
        &vault.key.to_bytes(),
        &recipient.key.to_bytes(),
        &asset.key.to_bytes(),
        &MPL_CORE.to_bytes(),
    );
    if !signature.verify_with_prepared(&intent, key) {
        return Err(ProgramError::Custom(2));
    }
    let next = request.next_nonce().ok_or(ProgramError::ArithmeticOverflow)?;
    drop(state);

    // Core TransferV1: asset, collection (or Core as "none"), payer = fee payer, authority = vault (PDA signer),
    // new owner, system program and log wrapper as "none". Data: discriminator, compression_proof = None.
    let transfer = Instruction {
        program_id: MPL_CORE,
        accounts: vec![
            AccountMeta::new(*asset.key, false),
            AccountMeta::new_readonly(*collection.key, false),
            AccountMeta::new(*fee_payer.key, true),
            AccountMeta::new_readonly(*vault.key, true),
            AccountMeta::new_readonly(*recipient.key, false),
            AccountMeta::new_readonly(MPL_CORE, false),
            AccountMeta::new_readonly(MPL_CORE, false),
        ],
        data: vec![TRANSFER_V1, 0],
    };
    let bump_seed = [bump];
    invoke_signed(
        &transfer,
        &[asset.clone(), collection.clone(), fee_payer.clone(), vault.clone(), recipient.clone(), core.clone()],
        &[&[SEED, &fingerprint, &bump_seed]],
    )?;
    // Exactly the signed asset now belongs to exactly the signed recipient; the vault's lamports are untouched.
    if read_asset(asset)?.0 != *recipient.key || vault.lamports() != before {
        return Err(ProgramError::Custom(3));
    }
    vault.try_borrow_mut_data()?[8..16].copy_from_slice(&next.to_le_bytes());
    **vault.try_borrow_mut_lamports()? = remaining;
    **fee_payer.try_borrow_mut_lamports()? = fee_payer
        .lamports()
        .checked_add(request.reimbursement)
        .ok_or(ProgramError::ArithmeticOverflow)?;
    Ok(())
}
