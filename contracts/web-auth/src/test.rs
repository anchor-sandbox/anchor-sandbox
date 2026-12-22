extern crate std;

use super::*;
use soroban_sdk::testutils::{
    Address as _, AuthorizedFunction, AuthorizedInvocation, MockAuth, MockAuthInvoke,
};
use soroban_sdk::{IntoVal, Val, Vec};

fn args(
    env: &Env,
    account: &Address,
    server: &Address,
    client_domain: Option<&Address>,
) -> Map<Symbol, String> {
    let mut m = Map::new(env);
    m.set(Symbol::new(env, "account"), account.to_string());
    m.set(
        Symbol::new(env, "home_domain"),
        String::from_str(env, "localhost:8000"),
    );
    m.set(
        Symbol::new(env, "web_auth_domain"),
        String::from_str(env, "localhost:8000"),
    );
    m.set(
        Symbol::new(env, "web_auth_domain_account"),
        server.to_string(),
    );
    m.set(
        Symbol::new(env, "nonce"),
        String::from_str(env, "1234567890"),
    );
    if let Some(cd) = client_domain {
        m.set(
            Symbol::new(env, "client_domain"),
            String::from_str(env, "wallet.example"),
        );
        m.set(Symbol::new(env, "client_domain_account"), cd.to_string());
    }
    m
}

fn setup() -> (Env, Address, WebAuthContractClient<'static>) {
    let env = Env::default();
    let admin = Address::generate(&env);
    let id = env.register(WebAuthContract, (&admin,));
    let client = WebAuthContractClient::new(&env, &id);
    (env, admin, client)
}

#[test]
fn requires_account_and_server_auth() {
    let (env, _admin, client) = setup();
    env.mock_all_auths();
    let account = Address::generate(&env);
    let server = Address::generate(&env);
    let a = args(&env, &account, &server, None);
    client.web_auth_verify(&a);
    let auths = env.auths();
    assert_eq!(auths.len(), 2);
    let expected_args: Vec<Val> = (a.clone(),).into_val(&env);
    for (addr, inv) in auths.iter() {
        assert!(addr == &account || addr == &server);
        assert_eq!(
            inv,
            &AuthorizedInvocation {
                function: AuthorizedFunction::Contract((
                    client.address.clone(),
                    Symbol::new(&env, "web_auth_verify"),
                    expected_args.clone()
                )),
                sub_invocations: std::vec![],
            }
        );
    }
}

#[test]
fn requires_client_domain_auth_when_present() {
    let (env, _admin, client) = setup();
    env.mock_all_auths();
    let account = Address::generate(&env);
    let server = Address::generate(&env);
    let cd = Address::generate(&env);
    client.web_auth_verify(&args(&env, &account, &server, Some(&cd)));
    assert_eq!(env.auths().len(), 3);
}

#[test]
fn fails_without_the_client_signature() {
    let (env, _admin, client) = setup();
    let account = Address::generate(&env);
    let server = Address::generate(&env);
    let a = args(&env, &account, &server, None);
    // Only the server authorizes: the account's require_auth must fail.
    env.mock_auths(&[MockAuth {
        address: &server,
        invoke: &MockAuthInvoke {
            contract: &client.address,
            fn_name: "web_auth_verify",
            args: (a.clone(),).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    assert!(client.try_web_auth_verify(&a).is_err());
}

#[test]
fn missing_arguments_are_errors() {
    let (env, _admin, client) = setup();
    env.mock_all_auths();
    let m: Map<Symbol, String> = Map::new(&env);
    assert_eq!(
        client.try_web_auth_verify(&m),
        Err(Ok(WebAuthError::MissingArgument))
    );
    let mut only_account = Map::new(&env);
    only_account.set(
        Symbol::new(&env, "account"),
        Address::generate(&env).to_string(),
    );
    assert_eq!(
        client.try_web_auth_verify(&only_account),
        Err(Ok(WebAuthError::MissingArgument))
    );
}

#[test]
fn admin_and_upgrade_auth() {
    let (env, admin, client) = setup();
    assert_eq!(client.admin(), admin);
    client.extend_ttl();
    // Without the admin's authorization an upgrade is refused.
    let hash = BytesN::from_array(&env, &[0u8; 32]);
    assert!(client.try_upgrade(&hash).is_err());
}
