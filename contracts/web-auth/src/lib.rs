//! SEP-45 web authentication contract used by AnchorSandbox.
//!
//! Follows SEP-45 v0.1.1 "Web Authentication Contract": `web_auth_verify` requires the
//! authorization of `account`, of `web_auth_domain_account` (the server SIGNING_KEY) and,
//! when present, of `client_domain_account`. Every other argument is ignored here and
//! checked by the server. Testnet only, unaudited.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, BytesN, ContractExecutable, Env,
    Map, String, Symbol,
};

/// Keep the instance alive for about 30 days (5 second ledgers) whenever it is used.
pub const INSTANCE_TTL_THRESHOLD: u32 = 17_280 * 7;
pub const INSTANCE_TTL_EXTEND_TO: u32 = 17_280 * 30;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum WebAuthError {
    MissingArgument = 1,
    NotInitialized = 2,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
}

#[contract]
pub struct WebAuthContract;

fn require(env: &Env, args: &Map<Symbol, String>, key: &str) -> Result<Address, WebAuthError> {
    args.get(Symbol::new(env, key))
        .map(|a| Address::from_string(&a))
        .ok_or(WebAuthError::MissingArgument)
}

#[contractimpl]
impl WebAuthContract {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    /// Verifies that the client (and the server, and optionally the client domain) authorized
    /// this exact set of arguments.
    pub fn web_auth_verify(env: Env, args: Map<Symbol, String>) -> Result<(), WebAuthError> {
        require(&env, &args, "account")?.require_auth();
        require(&env, &args, "web_auth_domain_account")?.require_auth();
        if let Some(client_domain_account) = args.get(Symbol::new(&env, "client_domain_account")) {
            Address::from_string(&client_domain_account).require_auth();
        }
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
        Ok(())
    }

    /// Extend the instance TTL. Anyone may pay for this.
    pub fn extend_ttl(env: Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND_TO);
    }

    pub fn admin(env: Env) -> Result<Address, WebAuthError> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(WebAuthError::NotInitialized)
    }

    /// Replace the contract code. Admin only.
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) -> Result<(), WebAuthError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(WebAuthError::NotInitialized)?;
        admin.require_auth();
        env.deployer()
            .update_current_contract(ContractExecutable::Wasm(new_wasm_hash));
        Ok(())
    }
}

#[cfg(test)]
mod test;
