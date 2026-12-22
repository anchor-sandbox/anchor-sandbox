//! A minimal contract account (C... address) controlled by one ed25519 key.
//! AnchorSandbox's test wallet uses it to log in with SEP-45 and to send SBX from a
//! contract account. Testnet only, unaudited: not a wallet to keep funds in.
#![no_std]

use soroban_sdk::auth::{Context, CustomAccountInterface};
use soroban_sdk::crypto::Hash;
use soroban_sdk::{contract, contracterror, contractimpl, contracttype, BytesN, Env, Vec};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AccountError {
    UnknownSigner = 1,
}

/// The signature format: `{ public_key, signature }`, an ed25519 signature of the payload.
#[contracttype]
#[derive(Clone)]
pub struct Ed25519Signature {
    pub public_key: BytesN<32>,
    pub signature: BytesN<64>,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Owner,
}

pub const TTL_THRESHOLD: u32 = 17_280 * 7;
pub const TTL_EXTEND_TO: u32 = 17_280 * 30;

#[contract]
pub struct TestAccount;

#[contractimpl]
impl TestAccount {
    pub fn __constructor(env: Env, owner: BytesN<32>) {
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    pub fn owner(env: Env) -> BytesN<32> {
        env.storage().instance().get(&DataKey::Owner).unwrap()
    }
}

#[contractimpl]
impl CustomAccountInterface for TestAccount {
    type Signature = Ed25519Signature;
    type Error = AccountError;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: Ed25519Signature,
        _auth_contexts: Vec<Context>,
    ) -> Result<(), AccountError> {
        let owner: BytesN<32> = env
            .storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(AccountError::UnknownSigner)?;
        if owner != signature.public_key {
            return Err(AccountError::UnknownSigner);
        }
        // Panics (and so fails authorization) if the signature is wrong.
        env.crypto().ed25519_verify(
            &signature.public_key,
            &signature_payload.into(),
            &signature.signature,
        );
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        Ok(())
    }
}

#[cfg(test)]
mod test {
    extern crate std;
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use soroban_sdk::{testutils::BytesN as _, IntoVal};

    #[test]
    fn checks_the_owner_signature() {
        let env = Env::default();
        let sk = SigningKey::from_bytes(&[7u8; 32]);
        let owner = BytesN::from_array(&env, &sk.verifying_key().to_bytes());
        let id = env.register(TestAccount, (&owner,));
        let payload = BytesN::<32>::random(&env);
        let sig = sk.sign(&payload.to_array());
        let good = Ed25519Signature {
            public_key: owner.clone(),
            signature: BytesN::from_array(&env, &sig.to_bytes()),
        };
        let ok = env.try_invoke_contract_check_auth::<AccountError>(
            &id,
            &payload,
            good.clone().into_val(&env),
            &Vec::new(&env),
        );
        assert!(ok.is_ok());

        let other = SigningKey::from_bytes(&[9u8; 32]);
        let bad_key = Ed25519Signature {
            public_key: BytesN::from_array(&env, &other.verifying_key().to_bytes()),
            signature: BytesN::from_array(&env, &other.sign(&payload.to_array()).to_bytes()),
        };
        let r = env.try_invoke_contract_check_auth::<AccountError>(
            &id,
            &payload,
            bad_key.into_val(&env),
            &Vec::new(&env),
        );
        assert_eq!(r, Err(Ok(AccountError::UnknownSigner)));

        let mut forged = good.signature.to_array();
        forged[0] ^= 1;
        let bad_sig = Ed25519Signature {
            public_key: owner,
            signature: BytesN::from_array(&env, &forged),
        };
        let r = env.try_invoke_contract_check_auth::<AccountError>(
            &id,
            &payload,
            bad_sig.into_val(&env),
            &Vec::new(&env),
        );
        assert!(r.is_err());
    }
}
