CREATE TABLE IF NOT EXISTS merchants (
  vault              text PRIMARY KEY,
  name               text NOT NULL,
  website            text NOT NULL,
  invoice_public_key text NOT NULL -- hex
);

CREATE TABLE IF NOT EXISTS invoices (
  id           text PRIMARY KEY, -- 64-bit, too big for a JavaScript number
  vault        text NOT NULL REFERENCES merchants (vault),
  -- The pay link. Not the ID: that becomes public onchain, and the link shows private details.
  link_token   text NOT NULL UNIQUE,
  address      text NOT NULL,    -- W...
  token        text NOT NULL,
  amount       text NOT NULL,    -- smallest unit
  expires_at   text NOT NULL,    -- unix seconds
  customer     text NOT NULL,
  details      text NOT NULL,    -- the exact text that was hashed
  salt         text NOT NULL,    -- hex
  details_hash text NOT NULL,    -- hex
  signature    text NOT NULL,    -- base64
  void         boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS invoices_by_date ON invoices (vault, created_at DESC);

-- One row per token transfer into the vault. This is the only thing we add up.
CREATE TABLE IF NOT EXISTS payments (
  event_id   text PRIMARY KEY, -- from Stellar, so reading an event twice can't count it twice
  vault      text NOT NULL REFERENCES merchants (vault),
  invoice_id text,             -- NULL when the transfer didn't name an invoice
  payer      text NOT NULL,
  amount     text NOT NULL,    -- smallest unit
  tx_hash    text NOT NULL,
  paid_at    timestamptz NOT NULL,
  reviewed   boolean NOT NULL DEFAULT false -- the merchant has looked at a payment with no invoice
);

CREATE INDEX IF NOT EXISTS payments_by_invoice ON payments (vault, invoice_id);

-- How far we have read. Saved in the same transaction as the payments.
CREATE TABLE IF NOT EXISTS sync_state (
  vault     text PRIMARY KEY REFERENCES merchants (vault),
  cursor    text,
  synced_at timestamptz,       -- last time we were fully caught up
  gap_since timestamptz        -- set if Stellar dropped events before we read them
);

-- Small secrets the server makes for itself, such as the relayer's free testnet key.
CREATE TABLE IF NOT EXISTS settings (
  name  text PRIMARY KEY,
  value text NOT NULL
);
