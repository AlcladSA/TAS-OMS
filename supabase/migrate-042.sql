-- Quotation currency. Run once in the Supabase SQL Editor; safe to run again.
-- orders.currency: the quote's currency (SAR unless picked otherwise); fx_rate: SAR for 1 unit of it, so credit
-- limits and auto-approve compare in SAR. VAT exemption needs no column: an exempt quote has vat_rate 0.
alter table orders add column if not exists currency text not null default 'SAR' check (currency ~ '^[A-Z]{3}$');
alter table orders add column if not exists fx_rate numeric not null default 1 check (fx_rate > 0);
