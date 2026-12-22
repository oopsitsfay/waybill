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
