#![no_std]
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient,
    xdr::ToXdr, Address, Bytes, BytesN, Env, MuxedAddress,
};

const INVOICE_CTX: &[u8] = b"invoice-vault/invoice/v1";
const PAYOUT_CTX: &[u8] = b"invoice-vault/payout/v1";
const DAY: u64 = 86_400;

#[contracttype]
#[derive(Clone)]
pub struct Invoice {
    pub id: u64,                  // random, also the ID inside the W address
    pub token: Address,           // USDC or XLM asset contract
    pub amount: i128,             // in the token's smallest unit (7 decimals)
    pub expires_at: u64,          // unix seconds
    pub details_hash: BytesN<32>, // sha256 of the private details + a random salt
}

#[contracttype]
#[derive(Clone)]
pub struct Payout {
    pub nonce: u64,
    pub token: Address,
    pub to: Address,
    pub amount: i128,
    pub expires_at: u64,
}

#[contracttype]
pub enum Key {
    Owner,
    InvoiceKey,
    PayoutKey,
    Nonce,
    DailyLimit(Address),
    Spent(Address, u64),
    Paid(u64),
    Voided(u64),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadAmount = 1,
    Expired = 2,
    WrongAddress = 3,
    Voided = 4,
    TooMuch = 5,
    TokenNotAllowed = 6,
    OverDailyLimit = 7,
    BadNonce = 8,
}

#[contractevent]
pub struct InvoicePaid {
    #[topic]
    pub id: u64,
    pub payer: Address,
    pub amount: i128,
    pub total_paid: i128,
}

#[contract]
pub struct InvoiceVault;

#[contractimpl]
impl InvoiceVault {
    pub fn __constructor(
        env: Env,
        owner: Address,
        invoice_key: BytesN<1952>,
        payout_key: BytesN<1952>,
        token: Address,
        daily_limit: i128,
    ) {
        let s = env.storage().instance();
        s.set(&Key::Owner, &owner);
        s.set(&Key::InvoiceKey, &invoice_key);
        s.set(&Key::PayoutKey, &payout_key);
        s.set(&Key::Nonce, &0u64);
        s.set(&Key::DailyLimit(token), &daily_limit);
    }

    /// Checks the merchant's signature, then moves the money. Traps if the invoice was altered.
    pub fn pay_invoice(
        env: Env,
        payer: Address,
        to: MuxedAddress,
        invoice: Invoice,
        amount: i128,
        signature: BytesN<3309>,
    ) -> Result<i128, Error> {
        payer.require_auth();
        let this = env.current_contract_address();
        if amount <= 0 || invoice.amount <= 0 {
            return Err(Error::BadAmount);
        }
        if env.ledger().timestamp() > invoice.expires_at {
            return Err(Error::Expired);
        }
        if to.address() != this || to.id() != Some(invoice.id) {
            return Err(Error::WrongAddress);
        }
        if !env.storage().instance().has(&Key::DailyLimit(invoice.token.clone())) {
            return Err(Error::TokenNotAllowed);
        }
        let store = env.storage().persistent();
        if store.has(&Key::Voided(invoice.id)) {
            return Err(Error::Voided);
        }
        let key: BytesN<1952> = env.storage().instance().get(&Key::InvoiceKey).unwrap();
        env.crypto().ml_dsa_65_verify(
            &key,
            &Self::invoice_message(env.clone(), invoice.clone()),
            &signature,
            &Bytes::from_slice(&env, INVOICE_CTX),
        );
        let paid: i128 = store.get(&Key::Paid(invoice.id)).unwrap_or(0);
        if amount > invoice.amount - paid {
            return Err(Error::TooMuch);
        }
        let total_paid = paid + amount;
        store.set(&Key::Paid(invoice.id), &total_paid);
        TokenClient::new(&env, &invoice.token).transfer(&payer, &to, &amount);
        InvoicePaid { id: invoice.id, payer, amount, total_paid }.publish(&env);
        Ok(total_paid)
    }

    /// Everyday payout: owner (passkey) only, capped per token per day.
    pub fn payout_small(env: Env, token: Address, to: Address, amount: i128) -> Result<(), Error> {
        Self::owner(&env).require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let limit: i128 = env
            .storage()
            .instance()
            .get(&Key::DailyLimit(token.clone()))
            .ok_or(Error::TokenNotAllowed)?;
        let spent_key = Key::Spent(token.clone(), env.ledger().timestamp() / DAY);
        let spent: i128 = env.storage().persistent().get(&spent_key).unwrap_or(0);
        if amount > limit - spent {
            return Err(Error::OverDailyLimit);
        }
        env.storage().persistent().set(&spent_key, &(spent + amount));
        TokenClient::new(&env, &token).transfer(&env.current_contract_address(), &to, &amount);
        Ok(())
    }

    /// Large payout: owner (passkey) AND an ML-DSA signature over these exact details.
    pub fn payout_large(env: Env, payout: Payout, signature: BytesN<3309>) -> Result<(), Error> {
        Self::owner(&env).require_auth();
        if payout.amount <= 0 {
            return Err(Error::BadAmount);
        }
        if env.ledger().timestamp() > payout.expires_at {
            return Err(Error::Expired);
        }
        let s = env.storage().instance();
        let nonce: u64 = s.get(&Key::Nonce).unwrap();
        if payout.nonce != nonce {
            return Err(Error::BadNonce);
        }
        let key: BytesN<1952> = s.get(&Key::PayoutKey).unwrap();
        env.crypto().ml_dsa_65_verify(
            &key,
            &Self::payout_message(env.clone(), payout.clone()),
            &signature,
            &Bytes::from_slice(&env, PAYOUT_CTX),
        );
        s.set(&Key::Nonce, &(nonce + 1));
        TokenClient::new(&env, &payout.token).transfer(
            &env.current_contract_address(),
            &payout.to,
            &payout.amount,
        );
        Ok(())
    }

    pub fn void_invoice(env: Env, id: u64) {
        Self::owner(&env).require_auth();
        env.storage().persistent().set(&Key::Voided(id), &true);
    }

    pub fn paid(env: Env, id: u64) -> i128 {
        env.storage().persistent().get(&Key::Paid(id)).unwrap_or(0)
    }

    pub fn nonce(env: Env) -> u64 {
        env.storage().instance().get(&Key::Nonce).unwrap()
    }

    pub fn invoice_key(env: Env) -> BytesN<1952> {
        env.storage().instance().get(&Key::InvoiceKey).unwrap()
    }

    /// The exact bytes that get signed: network + this vault + the data.
    pub fn invoice_message(env: Env, invoice: Invoice) -> Bytes {
        (env.ledger().network_id(), env.current_contract_address(), invoice).to_xdr(&env)
    }

    pub fn payout_message(env: Env, payout: Payout) -> Bytes {
        (env.ledger().network_id(), env.current_contract_address(), payout).to_xdr(&env)
    }
}

impl InvoiceVault {
    fn owner(env: &Env) -> Address {
        env.storage().instance().get(&Key::Owner).unwrap()
    }
}

#[cfg(test)]
mod test;
