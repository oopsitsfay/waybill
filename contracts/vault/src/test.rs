extern crate std;

use super::*;
use ml_dsa::{MlDsa65, SigningKey};
use soroban_sdk::{
    testutils::{
        Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke, MuxedAddress as _,
    },
    token::StellarAssetClient,
    IntoVal,
};

const NOW: u64 = 1_800_000_000;
const HOUR: u64 = 3_600;
const XLM: i128 = 10_000_000;
const INVOICE_SEED: u8 = 1;
const PAYOUT_SEED: u8 = 2;
const DAILY_LIMIT: i128 = 100 * XLM;

struct Setup {
    env: Env,
    vault: InvoiceVaultClient<'static>,
    token: Address,
    owner: Address,
    payer: Address,
}

fn signing_key(seed: u8) -> SigningKey<MlDsa65> {
    SigningKey::from_seed(&[seed; 32].into())
}

fn public_key(env: &Env, seed: u8) -> BytesN<1952> {
    let bytes = signing_key(seed).expanded_key().verifying_key().encode();
    Bytes::from_slice(env, &bytes).try_into().unwrap()
}

fn sign(env: &Env, seed: u8, message: &Bytes, context: &[u8]) -> BytesN<3309> {
    let message: std::vec::Vec<u8> = message.iter().collect();
    let signature =
        signing_key(seed).expanded_key().sign_deterministic(&message, context).unwrap().encode();
    Bytes::from_slice(env, &signature).try_into().unwrap()
}

impl Setup {
    /// A vault with a payer who holds 1,000 XLM. No authorization is mocked.
    fn without_auth() -> Self {
        let env = Env::default();
        env.ledger().set_timestamp(NOW);
        let owner = Address::generate(&env);
        let payer = Address::generate(&env);
        let token = Self::new_token(&env);
        let vault = Self::new_vault(&env, &owner, &token);
        let s = Setup { env, vault, token, owner, payer };
        s.mint(&s.token, &s.payer, 1_000 * XLM);
        s
    }

    fn new() -> Self {
        let s = Self::without_auth();
        s.env.mock_all_auths();
        s
    }

    /// Same, with 1,000 XLM already in the vault.
    fn funded() -> Self {
        let s = Self::new();
        s.mint(&s.token, &s.vault.address, 1_000 * XLM);
        s
    }

    fn new_token(env: &Env) -> Address {
        env.register_stellar_asset_contract_v2(Address::generate(env)).address()
    }

    fn new_vault(env: &Env, owner: &Address, token: &Address) -> InvoiceVaultClient<'static> {
        let id = env.register(
            InvoiceVault,
            (
                owner.clone(),
                public_key(env, INVOICE_SEED),
                public_key(env, PAYOUT_SEED),
                token.clone(),
                DAILY_LIMIT,
            ),
        );
        InvoiceVaultClient::new(env, &id)
    }

    /// Mints with a one-off mocked admin approval, so nothing else gets authorized.
    fn mint(&self, token: &Address, to: &Address, amount: i128) {
        let client = StellarAssetClient::new(&self.env, token);
        let admin = client.admin();
        client
            .mock_auths(&[MockAuth {
                address: &admin,
                invoke: &MockAuthInvoke {
                    contract: token,
                    fn_name: "mint",
                    args: (to, amount).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .mint(to, &amount);
    }

    fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.token).balance(who)
    }

    fn invoice(&self, id: u64) -> Invoice {
        Invoice {
            id,
            token: self.token.clone(),
            amount: 50 * XLM,
            expires_at: NOW + HOUR,
            details_hash: BytesN::from_array(&self.env, &[7; 32]),
        }
    }

    fn sign_invoice(&self, invoice: &Invoice) -> BytesN<3309> {
        sign(&self.env, INVOICE_SEED, &self.vault.invoice_message(invoice), INVOICE_CTX)
    }

    fn address(&self, id: u64) -> MuxedAddress {
        MuxedAddress::new(self.vault.address.clone(), id)
    }

    /// Pays to the invoice's own W address.
    fn pay(&self, invoice: &Invoice, amount: i128, signature: &BytesN<3309>) -> Outcome<i128> {
        self.pay_to(&self.address(invoice.id), invoice, amount, signature)
    }

    fn pay_to(
        &self,
        to: &MuxedAddress,
        invoice: &Invoice,
        amount: i128,
        signature: &BytesN<3309>,
    ) -> Outcome<i128> {
        outcome(self.vault.try_pay_invoice(&self.payer, to, invoice, &amount, signature))
    }

    fn payout(&self, amount: i128) -> Payout {
        Payout {
            nonce: self.vault.nonce(),
            token: self.token.clone(),
            to: Address::generate(&self.env),
            amount,
            expires_at: NOW + HOUR,
        }
    }

    fn sign_payout(&self, payout: &Payout) -> BytesN<3309> {
        sign(&self.env, PAYOUT_SEED, &self.vault.payout_message(payout), PAYOUT_CTX)
    }

    fn pay_out(&self, payout: &Payout, signature: &BytesN<3309>) -> Outcome<()> {
        outcome(self.vault.try_payout_large(payout, signature))
    }

    fn assert_nothing_paid(&self, id: u64) {
        assert_eq!(self.vault.paid(&id), 0);
        assert_eq!(self.balance(&self.payer), 1_000 * XLM);
        assert_eq!(self.balance(&self.vault.address), 0);
    }

    fn assert_nothing_paid_out(&self) {
        assert_eq!(self.balance(&self.vault.address), 1_000 * XLM);
        assert_eq!(self.vault.nonce(), 0);
    }
}

/// What a call did: worked, returned one of our errors, or trapped in the host
/// (a failed signature or a missing authorization).
#[derive(Debug, PartialEq)]
enum Outcome<T> {
    Done(T),
    Refused(Error),
    Trapped,
}
use Outcome::*;

fn outcome<T, C: std::fmt::Debug, I>(result: Result<Result<T, C>, Result<Error, I>>) -> Outcome<T> {
    match result {
        Ok(value) => Done(value.unwrap()),
        Err(Ok(error)) => Refused(error),
        Err(Err(_)) => Trapped,
    }
}

// --- pay_invoice ---

#[test]
fn full_payment_moves_the_money() {
    let s = Setup::new();
    // An ID above 2^53 and i64::MAX, to be sure all 64 bits survive.
    let invoice = s.invoice(u64::MAX - 1);
    let signature = s.sign_invoice(&invoice);

    assert_eq!(s.pay(&invoice, 50 * XLM, &signature), Done(50 * XLM));
    // One token transfer and one InvoicePaid.
    assert_eq!(s.env.events().all().events().len(), 2);
    assert_eq!(s.vault.paid(&invoice.id), 50 * XLM);
    assert_eq!(s.balance(&s.vault.address), 50 * XLM);
    assert_eq!(s.balance(&s.payer), 950 * XLM);
}

#[test]
fn part_payments_add_up_and_overpayment_is_refused() {
    let s = Setup::new();
    let invoice = s.invoice(1);
    let signature = s.sign_invoice(&invoice);

    assert_eq!(s.pay(&invoice, 50 * XLM + 1, &signature), Refused(Error::TooMuch));
    assert_eq!(s.pay(&invoice, 20 * XLM, &signature), Done(20 * XLM));
    assert_eq!(s.pay(&invoice, 30 * XLM + 1, &signature), Refused(Error::TooMuch));
    assert_eq!(s.pay(&invoice, 30 * XLM, &signature), Done(50 * XLM));
    // Replaying a fully paid invoice takes nothing more.
    assert_eq!(s.pay(&invoice, 1, &signature), Refused(Error::TooMuch));
    assert_eq!(s.balance(&s.vault.address), 50 * XLM);
}

#[test]
fn invoices_are_tracked_separately() {
    let s = Setup::new();
    let (a, b) = (s.invoice(1), s.invoice(2));
    s.pay(&a, 50 * XLM, &s.sign_invoice(&a));
    s.pay(&b, 10 * XLM, &s.sign_invoice(&b));
    assert_eq!(s.vault.paid(&1), 50 * XLM);
    assert_eq!(s.vault.paid(&2), 10 * XLM);
    assert_eq!(s.vault.paid(&3), 0);
}

#[test]
fn any_altered_field_is_rejected() {
    let s = Setup::new();
    let original = s.invoice(1);
    let signature = s.sign_invoice(&original);

    let cheaper = Invoice { amount: 1, ..original.clone() };
    let dearer = Invoice { amount: 500 * XLM, ..original.clone() };
    let later = Invoice { expires_at: NOW + 1_000 * HOUR, ..original.clone() };
    let details =
        Invoice { details_hash: BytesN::from_array(&s.env, &[8; 32]), ..original.clone() };
    // The W address is changed to match here, so only the signature can catch it.
    let other_id = Invoice { id: 2, ..original.clone() };

    for altered in [cheaper, dearer, later, details, other_id] {
        assert_eq!(s.pay(&altered, 1, &signature), Trapped);
        s.assert_nothing_paid(altered.id);
    }
    // The untouched invoice still works.
    assert_eq!(s.pay(&original, 1, &signature), Done(1));
}

#[test]
fn altered_signature_is_rejected() {
    let s = Setup::new();
    let invoice = s.invoice(1);
    let mut signature = s.sign_invoice(&invoice).to_array();
    signature[100] ^= 1;
    let signature = BytesN::from_array(&s.env, &signature);
    assert_eq!(s.pay(&invoice, 1, &signature), Trapped);
    s.assert_nothing_paid(1);
}

#[test]
fn invoice_signed_by_the_wrong_key_or_context_is_rejected() {
    let s = Setup::new();
    let invoice = s.invoice(1);
    let message = s.vault.invoice_message(&invoice);

    let stranger = sign(&s.env, 9, &message, INVOICE_CTX);
    let payout_key = sign(&s.env, PAYOUT_SEED, &message, INVOICE_CTX);
    let wrong_context = sign(&s.env, INVOICE_SEED, &message, PAYOUT_CTX);
    for signature in [stranger, payout_key, wrong_context] {
        assert_eq!(s.pay(&invoice, 1, &signature), Trapped);
    }
    s.assert_nothing_paid(1);
}

#[test]
fn signature_does_not_work_on_another_vault() {
    let s = Setup::new();
    let invoice = s.invoice(1);
    let signature = s.sign_invoice(&invoice);
    // Same owner, same keys, different address.
    let other = Setup::new_vault(&s.env, &s.owner, &s.token);
    let to = MuxedAddress::new(other.address.clone(), 1);

    let result = other.try_pay_invoice(&s.payer, &to, &invoice, &1, &signature);
    assert_eq!(outcome(result), Trapped);
    assert_eq!(s.balance(&other.address), 0);
}

#[test]
fn signature_does_not_work_on_another_network() {
    let s = Setup::new();
    let invoice = s.invoice(1);
    let signature = s.sign_invoice(&invoice);
    s.env.ledger().set_network_id([42; 32]);
    assert_eq!(s.pay(&invoice, 1, &signature), Trapped);
    s.assert_nothing_paid(1);
}

#[test]
fn wrong_address_is_rejected() {
    let s = Setup::new();
    let invoice = s.invoice(1);
    let signature = s.sign_invoice(&invoice);

    let other_invoice = s.address(2);
    let no_id: MuxedAddress = s.vault.address.clone().into();
    let other_contract = MuxedAddress::new(s.token.clone(), 1);
    for to in [other_invoice, no_id, other_contract] {
        assert_eq!(s.pay_to(&to, &invoice, 1, &signature), Refused(Error::WrongAddress));
    }
    s.assert_nothing_paid(1);
}

#[test]
fn expired_invoice_is_rejected() {
    let s = Setup::new();
    let invoice = s.invoice(1);
    let signature = s.sign_invoice(&invoice);

    s.env.ledger().set_timestamp(invoice.expires_at + 1);
    assert_eq!(s.pay(&invoice, 1, &signature), Refused(Error::Expired));
    s.assert_nothing_paid(1);
    // The expiry second itself still counts.
    s.env.ledger().set_timestamp(invoice.expires_at);
    assert_eq!(s.pay(&invoice, 1, &signature), Done(1));
}

#[test]
fn zero_and_negative_amounts_are_rejected() {
    let s = Setup::new();
    let invoice = s.invoice(1);
    let signature = s.sign_invoice(&invoice);
    assert_eq!(s.pay(&invoice, 0, &signature), Refused(Error::BadAmount));
    assert_eq!(s.pay(&invoice, -1, &signature), Refused(Error::BadAmount));

    let free = Invoice { amount: 0, ..invoice };
    assert_eq!(s.pay(&free, 1, &s.sign_invoice(&free)), Refused(Error::BadAmount));
    s.assert_nothing_paid(1);
}

#[test]
fn unlisted_token_is_rejected() {
    let s = Setup::new();
    let fake = Setup::new_token(&s.env);
    s.mint(&fake, &s.payer, 1_000 * XLM);
    s.env.mock_all_auths();
    let invoice = Invoice { token: fake, ..s.invoice(1) };
    // Even with a genuine merchant signature.
    let signature = s.sign_invoice(&invoice);
    assert_eq!(s.pay(&invoice, 1, &signature), Refused(Error::TokenNotAllowed));
}

#[test]
fn void_blocks_new_and_part_paid_invoices() {
    let s = Setup::new();
    let invoice = s.invoice(1);
    let signature = s.sign_invoice(&invoice);
    s.pay(&invoice, 10 * XLM, &signature);

    s.vault.void_invoice(&1);
    assert_eq!(s.pay(&invoice, 1, &signature), Refused(Error::Voided));
    assert_eq!(s.vault.paid(&1), 10 * XLM);

    // Other invoices are unaffected.
    let other = s.invoice(2);
    assert_eq!(s.pay(&other, 1, &s.sign_invoice(&other)), Done(1));
}

#[test]
fn failed_transfer_does_not_mark_the_invoice_paid() {
    let s = Setup::new();
    let invoice = Invoice { amount: 5_000 * XLM, ..s.invoice(1) };
    let signature = s.sign_invoice(&invoice);
    // The payer only has 1,000.
    assert!(!matches!(s.pay(&invoice, 5_000 * XLM, &signature), Done(_)));
    s.assert_nothing_paid(1);
}

// --- payout_small ---

#[test]
fn small_payouts_share_a_daily_limit() {
    let s = Setup::funded();
    let to = Address::generate(&s.env);
    let pay_out = |amount| outcome(s.vault.try_payout_small(&s.token, &to, &amount));

    assert_eq!(pay_out(DAILY_LIMIT + 1), Refused(Error::OverDailyLimit));
    assert_eq!(pay_out(60 * XLM), Done(()));
    assert_eq!(pay_out(40 * XLM + 1), Refused(Error::OverDailyLimit));
    assert_eq!(pay_out(40 * XLM), Done(()));
    assert_eq!(pay_out(1), Refused(Error::OverDailyLimit));
    assert_eq!(s.balance(&to), DAILY_LIMIT);

    // The next UTC day starts fresh, and not a second earlier.
    let tomorrow = (NOW / DAY + 1) * DAY;
    s.env.ledger().set_timestamp(tomorrow - 1);
    assert_eq!(pay_out(1), Refused(Error::OverDailyLimit));
    s.env.ledger().set_timestamp(tomorrow);
    assert_eq!(pay_out(DAILY_LIMIT), Done(()));
    assert_eq!(s.balance(&to), 2 * DAILY_LIMIT);
}

#[test]
fn small_payout_rejects_bad_amounts_and_unlisted_tokens() {
    let s = Setup::funded();
    let to = Address::generate(&s.env);
    let fake = Setup::new_token(&s.env);
    let pay_out = |token, amount| outcome(s.vault.try_payout_small(token, &to, &amount));
    assert_eq!(pay_out(&s.token, 0), Refused(Error::BadAmount));
    // A negative payout must not refill the day's allowance.
    assert_eq!(pay_out(&s.token, -XLM), Refused(Error::BadAmount));
    assert_eq!(pay_out(&fake, 1), Refused(Error::TokenNotAllowed));
    s.assert_nothing_paid_out();
}

// --- payout_large ---

#[test]
fn large_payout_works_once() {
    let s = Setup::funded();
    let payout = s.payout(500 * XLM);
    let signature = s.sign_payout(&payout);

    assert_eq!(s.pay_out(&payout, &signature), Done(()));
    assert_eq!(s.balance(&payout.to), 500 * XLM);
    assert_eq!(s.vault.nonce(), 1);

    // Replay, both as-is and with the nonce bumped.
    assert_eq!(s.pay_out(&payout, &signature), Refused(Error::BadNonce));
    let bumped = Payout { nonce: 1, ..payout.clone() };
    assert_eq!(s.pay_out(&bumped, &signature), Trapped);
    assert_eq!(s.balance(&payout.to), 500 * XLM);
}

#[test]
fn altered_payout_is_rejected() {
    let s = Setup::funded();
    let original = s.payout(500 * XLM);
    let signature = s.sign_payout(&original);

    let thief = Payout { to: Address::generate(&s.env), ..original.clone() };
    let more = Payout { amount: 501 * XLM, ..original.clone() };
    let later = Payout { expires_at: NOW + 1_000 * HOUR, ..original.clone() };
    let token = Payout { token: Setup::new_token(&s.env), ..original.clone() };
    for altered in [thief, more, later, token] {
        assert_eq!(s.pay_out(&altered, &signature), Trapped);
    }
    s.assert_nothing_paid_out();
}

#[test]
fn payout_signed_by_the_wrong_key_or_context_is_rejected() {
    let s = Setup::funded();
    let payout = s.payout(500 * XLM);
    let message = s.vault.payout_message(&payout);

    // A leaked invoice key must not be able to empty the vault.
    let invoice_key = sign(&s.env, INVOICE_SEED, &message, PAYOUT_CTX);
    let wrong_context = sign(&s.env, PAYOUT_SEED, &message, INVOICE_CTX);
    for signature in [invoice_key, wrong_context] {
        assert_eq!(s.pay_out(&payout, &signature), Trapped);
    }
    s.assert_nothing_paid_out();
}

#[test]
fn expired_early_nonce_and_bad_amount_payouts_are_rejected() {
    let s = Setup::funded();
    let good = s.payout(500 * XLM);

    let future = Payout { nonce: 1, ..good.clone() };
    assert_eq!(s.pay_out(&future, &s.sign_payout(&future)), Refused(Error::BadNonce));
    for amount in [0, -1] {
        let bad = Payout { amount, ..good.clone() };
        assert_eq!(s.pay_out(&bad, &s.sign_payout(&bad)), Refused(Error::BadAmount));
    }
    s.env.ledger().set_timestamp(good.expires_at + 1);
    assert_eq!(s.pay_out(&good, &s.sign_payout(&good)), Refused(Error::Expired));
    s.assert_nothing_paid_out();
}

#[test]
fn payout_signature_does_not_work_on_another_vault() {
    let s = Setup::funded();
    let payout = s.payout(500 * XLM);
    let signature = s.sign_payout(&payout);
    let other = Setup::new_vault(&s.env, &s.owner, &s.token);
    s.mint(&s.token, &other.address, 1_000 * XLM);
    s.env.mock_all_auths();
    assert_eq!(outcome(other.try_payout_large(&payout, &signature)), Trapped);
    assert_eq!(s.balance(&other.address), 1_000 * XLM);
}

// --- who can call what ---

#[test]
fn nothing_moves_without_authorization() {
    let s = Setup::without_auth();
    s.mint(&s.token, &s.vault.address, 1_000 * XLM);
    s.env.set_auths(&[]);
    let invoice = s.invoice(1);
    let payout = s.payout(500 * XLM);
    let to = Address::generate(&s.env);

    assert_eq!(s.pay(&invoice, 1, &s.sign_invoice(&invoice)), Trapped);
    // A valid ML-DSA signature alone is not enough for a large payout.
    assert_eq!(s.pay_out(&payout, &s.sign_payout(&payout)), Trapped);
    assert_eq!(outcome(s.vault.try_payout_small(&s.token, &to, &1)), Trapped);
    assert!(s.vault.try_void_invoice(&1).is_err());
    assert_eq!(s.balance(&s.payer), 1_000 * XLM);
    s.assert_nothing_paid_out();
}

#[test]
fn owner_functions_ask_for_the_owner() {
    let s = Setup::funded();
    let to = Address::generate(&s.env);
    let payout = s.payout(XLM);
    let signature = s.sign_payout(&payout);
    let approvers = || {
        let auths = s.env.auths();
        auths.into_iter().map(|(who, _)| who).collect::<std::vec::Vec<_>>()
    };

    s.vault.payout_small(&s.token, &to, &1);
    assert_eq!(approvers(), [s.owner.clone()]);
    s.vault.payout_large(&payout, &signature);
    assert_eq!(approvers(), [s.owner.clone()]);
    s.vault.void_invoice(&1);
    assert_eq!(approvers(), [s.owner.clone()]);
}

#[test]
fn invoice_key_is_public() {
    let s = Setup::new();
    assert_eq!(s.vault.invoice_key(), public_key(&s.env, INVOICE_SEED));
}
